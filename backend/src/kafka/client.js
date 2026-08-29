const { Kafka } = require('kafkajs');
const env = require('../config/env');

const kafka = new Kafka({
  clientId: env.KAFKA_CLIENT_ID,
  brokers: env.KAFKA_BROKERS.split(','),
  connectionTimeout: 3000,       // fail fast if broker unreachable
  requestTimeout: 5000,
  retry: {
    retries: 1,                  // only retry once instead of default 5
    initialRetryTime: 300,
  },
});

module.exports = kafka;