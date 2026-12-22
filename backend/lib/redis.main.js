const redis = require("redis");

const redisClient = redis.createClient({
  username: process.env.REDIS_USERNAME || "default",
  password: process.env.REDIS_PASSWORD,

  socket: {
    host: process.env.REDIS_SOCKET,
    port: Number(process.env.REDIS_PORT),
    connectTimeout: 10000,
  },
});

redisClient.on("error", (err) => {
  console.error("Redis client error:", err.message);
});

redisClient.on("ready", () => {
  console.log("Redis connected successfully");
});

redisClient.on("reconnecting", () => {
  console.log("Redis reconnecting...");
});

(async () => {
  try {
    await redisClient.connect();
  } catch (err) {
    console.error("Could not connect to Redis:", err.message);
  }
})();

module.exports = { redisClient };
