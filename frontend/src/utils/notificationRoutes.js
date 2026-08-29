/**
 * Utility functions for handling notification navigation based on notification type
 */

/**
 * Maps notification types to their corresponding routes
 * @param {Object} notification - The notification object containing type and data
 * @returns {string|null} - The route path or null if no route is applicable
 */
export const getNotificationRoute = (notification) => {
  if (!notification || !notification.type) return null;

  const { type, data } = notification;

  switch (type) {
    case 'MESSAGE':
      // Navigate to chat with specific conversation if data contains chatId
      if (data?.chatId) {
        return `/chat?chatId=${data.chatId}`;
      }
      return '/chat';

    case 'SESSION_REMINDER':
    case 'SESSION_BOOKED':
      // Navigate to sessions page, optionally to specific session
      if (data?.sessionId) {
        return `/sessions?sessionId=${data.sessionId}`;
      }
      return '/sessions';

    case 'REVIEW_RECEIVED':
      // Navigate to reviews or mentor profile
      if (data?.mentorId) {
        return `/mentors/${data.mentorId}`;
      }
      return '/dashboard';

    case 'SYSTEM':
      // System notifications typically don't have a specific destination
      return '/dashboard';

    default:
      // Fallback to dashboard for unknown notification types
      return '/dashboard';
  }
};

/**
 * Handles notification click by marking as read and navigating to appropriate route
 * @param {Object} notification - The notification object
 * @param {Function} markRead - Function to mark notification as read
 * @param {Function} navigate - React Router's navigate function
 * @param {Function} onClose - Optional function to close notification dropdown
 */
export const handleNotificationClick = (notification, markRead, navigate, onClose) => {
  // Mark notification as read
  if (markRead && notification?.id) {
    markRead(notification.id);
  }

  // Get the appropriate route
  const route = getNotificationRoute(notification);

  // Close dropdown if provided
  if (onClose) {
    onClose();
  }

  // Navigate to the route
  if (route) {
    navigate(route);
  }
};
