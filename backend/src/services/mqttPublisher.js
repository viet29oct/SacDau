const { logger } = require('../logger');

// Giữ client MQTT để các service gửi lệnh xuống mạch mà không phải require mqtt.js
// (mqtt.js require engine -> vòng lặp). Test mock hàm publish, không cần broker.
let client = null;

const setClient = (next) => {
  client = next;
};

const publish = (topic, payload) => {
  if (!client || !client.connected) {
    logger.warn({ topic }, 'MQTT: chưa kết nối broker, không gửi được lệnh');
    return false;
  }
  client.publish(topic, JSON.stringify(payload), { qos: 1, retain: false });
  return true;
};

module.exports = { setClient, publish };
