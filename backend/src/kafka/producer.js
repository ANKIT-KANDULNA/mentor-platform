const kafka = require('./client');
const { isKafkaConfigured } = require('./client');
const { v4: uuidv4 } = require('uuid');

const producer = kafka.producer();
let isConnected = false;

const initProducer = async () => {
  if (!isKafkaConfigured()) {
    console.log('ℹ️ Kafka disabled (optional); skipping producer connection.');
    return false;
  }
  await producer.connect();
  isConnected = true;
  console.log('✅ Kafka producer connected');
  return true;
};

const disconnectProducer = async () => {
  if (!isConnected) return;
  try {
    await producer.disconnect();
  } finally {
    isConnected = false;
  }
};

const produceEvent = async (topic, eventType, data) => {
  if (!isConnected) {
    return;
  }
  try {
    const event = {
      eventId: uuidv4(),
      eventType,
      timestamp: new Date().toISOString(),
      source: 'mentor-platform-api',
      data,
    };

    await producer.send({
      topic,
      messages: [
        {
          key: event.eventId,
          value: JSON.stringify(event),
        },
      ],
    });
  } catch (error) {
    console.error(`Kafka produce error [${topic}]:`, error.message);
  }
};

module.exports = { initProducer, disconnectProducer, produceEvent };
