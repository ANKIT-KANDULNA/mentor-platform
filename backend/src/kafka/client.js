const { Kafka } = require('kafkajs');
const env = require('../config/env');

const brokers = env.KAFKA_BROKERS.split(',')
  .map((b) => b.trim())
  .filter(Boolean);

const isKafkaConfigured = () => env.KAFKA_ENABLED && brokers.length > 0;

const kafka = new Kafka({
  clientId: env.KAFKA_CLIENT_ID,
  brokers: brokers.length > 0 ? brokers : ['localhost:9092'],
  connectionTimeout: 2000,
  requestTimeout: 5000,
  retry: {
    retries: 1,
    initialRetryTime: 300,
  },
});

module.exports = kafka;
module.exports.isKafkaConfigured = isKafkaConfigured;
