const http = require('http');
const ioClient = require('socket.io-client');
const { PrismaClient } = require('@prisma/client');
const { generateAccessToken } = require('../src/utils/token');
const { redisClient } = require('../src/redis/client');
const { isUserViewingConversation, setSocketActiveConversation } = require('../src/redis/activeConversation');
const { setUserOnline } = require('../src/redis/presence');
const notificationService = require('../src/modules/notification/notification.service');
const chatService = require('../src/modules/chat/chat.service');
const initSocketServer = require('../src/socket/index').initializeSocket;

const prisma = new PrismaClient();

describe('Real-time Messaging & Notification Suppression Integration Tests', () => {
  let server;
  let io;
  let socketUrl;
  let userA;
  let userB;
  let tokenA;
  let tokenB;
  let conversation;
  let clientSocketA;
  let clientSocketB;

  beforeAll(async () => {
    // Connect Redis if not connected
    if (!redisClient.isOpen) {
      await redisClient.connect();
    }

    // Clean up test data
    await prisma.notification.deleteMany({});
    await prisma.message.deleteMany({});
    await prisma.conversation.deleteMany({});
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-realtime' } }
    });

    // Create users
    userA = await prisma.user.create({
      data: {
        fullName: 'Realtime User A',
        email: 'test-realtime-a@example.com',
        passwordHash: 'hash',
        role: 'STUDENT',
        isActive: true
      }
    });
    tokenA = generateAccessToken({ id: userA.id, role: userA.role });

    userB = await prisma.user.create({
      data: {
        fullName: 'Realtime User B',
        email: 'test-realtime-b@example.com',
        passwordHash: 'hash',
        role: 'MENTOR',
        isActive: true
      }
    });
    tokenB = generateAccessToken({ id: userB.id, role: userB.role });

    // Create conversation
    conversation = await prisma.conversation.create({
      data: {
        userAId: userA.id,
        userBId: userB.id,
      }
    });

    // Start a HTTP + Socket.IO server on an ephemeral port
    server = http.createServer();
    io = await initSocketServer(server);
    
    await new Promise((resolve) => {
      server.listen(0, () => {
        const address = server.address();
        socketUrl = `http://localhost:${address.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    // 1. Close socket clients
    if (clientSocketA && clientSocketA.connected) clientSocketA.disconnect();
    if (clientSocketB && clientSocketB.connected) clientSocketB.disconnect();

    // Wait for client socket disconnections to fully propagate to the server
    await new Promise((resolve) => setTimeout(resolve, 500));

    // 2. Clean up DB
    await prisma.notification.deleteMany({});
    await prisma.message.deleteMany({});
    await prisma.conversation.deleteMany({});
    await prisma.user.deleteMany({
      where: { email: { contains: 'test-realtime' } }
    });
    await prisma.$disconnect();

    // 3. Clean up Redis keys created in tests
    const keys = await redisClient.keys('socket:*');
    for (const key of keys) {
      await redisClient.del(key);
    }
    const onlineKeys = await redisClient.keys('online:*');
    for (const key of onlineKeys) {
      await redisClient.del(key);
    }

    // 4. Close server and adapter Redis clients
    if (io) {
      if (io.sweeperInterval) {
        clearInterval(io.sweeperInterval);
      }
      if (io.pubClient) await io.pubClient.disconnect();
      if (io.subClient) await io.subClient.disconnect();
      io.close();
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }

    if (redisClient.isOpen) {
      await redisClient.disconnect();
    }
  });

  const connectSocketClient = (token) => {
    return new Promise((resolve, reject) => {
      const socket = ioClient(socketUrl, {
        auth: { token },
        transports: ['websocket'],
        forceNew: true
      });
      socket.on('connect', () => resolve(socket));
      socket.on('connect_error', (err) => reject(err));
    });
  };

  it('should successfully connect client sockets using valid tokens', async () => {
    clientSocketA = await connectSocketClient(tokenA);
    clientSocketB = await connectSocketClient(tokenB);

    expect(clientSocketA.connected).toBe(true);
    expect(clientSocketB.connected).toBe(true);
  });

  it('should reject socket connection with an invalid token', async () => {
    await expect(connectSocketClient('invalid-token')).rejects.toThrow();
  });

  it('should correctly register active conversation room in Redis', async () => {
    // Join conversation room from B's socket
    await new Promise((resolve) => {
      clientSocketB.emit('join-conversation', { conversationId: conversation.id }, (res) => {
        expect(res.success).toBe(true);
        resolve();
      });
    });

    const isViewing = await isUserViewingConversation(userB.id, conversation.id);
    expect(isViewing).toBe(true);
  });

  it('should suppress notification when recipient is viewing the conversation', async () => {
    // Send message from A (should trigger notification check for B, who is active)
    const msg = await chatService.sendMessage(conversation.id, userA.id, 'Sup, B?');
    await chatService.handleMessageBroadcastAndNotification(msg, userA.id, conversation.id);

    // Check notifications list for B (should be empty because B is actively viewing)
    const notifs = await prisma.notification.findMany({
      where: { userId: userB.id }
    });
    expect(notifs.length).toBe(0);
  });

  it('should create notification when recipient is NOT viewing the conversation', async () => {
    // B leaves conversation room
    await new Promise((resolve) => {
      clientSocketB.emit('leave-conversation', { conversationId: conversation.id });
      // Add slight delay to allow leave propagation in Redis
      setTimeout(resolve, 100);
    });

    const isViewing = await isUserViewingConversation(userB.id, conversation.id);
    expect(isViewing).toBe(false);

    // Send another message from A
    const msg = await chatService.sendMessage(conversation.id, userA.id, 'Are you there?');
    await chatService.handleMessageBroadcastAndNotification(msg, userA.id, conversation.id);

    // B should now have a MESSAGE notification in database
    const notifs = await prisma.notification.findMany({
      where: { userId: userB.id, type: 'MESSAGE' }
    });
    expect(notifs.length).toBe(1);
    expect(notifs[0].body).toContain('Realtime User A');
  });
});
