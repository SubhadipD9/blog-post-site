require("dotenv").config();

const express = require("express");
const mongoose = require("mongoose");
const { userRouter } = require("./routes/users");
const { blogsRoutes } = require("./routes/blogs");
const { homeRoute } = require("./routes/home");
const { commentRoutes } = require("./routes/comments");
const cors = require("cors");
const { rateLimiter } = require("./middlewares/rateLimiter");
const helmet = require("helmet");
const userAgent = require("express-useragent");
const { redisClient } = require("./lib/redis.main");

const app = express();

// Environment variables
const PORT = process.env.PORT || 3001;
const DB_URL = process.env.DB_URL;
const allowedOrigin = process.env.AUTHORIZE_URL;
const CRON_SECRET = process.env.CRON_SECRET;

// Basic middleware
app.use(express.json());
app.use(helmet());

async function checkMongoDB() {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("MongoDB is not connected");
  }

  // Lightweight database read
  await mongoose.connection.db
    .collection("health")
    .findOne({ _id: "keepalive" }, { maxTimeMS: 5000 });
}

async function checkRedis() {
  if (!redisClient.isReady) {
    throw new Error("Redis is not connected");
  }

  // Temporary key automatically expires after 60 seconds
  await redisClient.set("health:keepalive", new Date().toISOString(), {
    EX: 60,
  });
}

app.get("/api/health", async (req, res) => {
  // Prevent caching
  res.set("Cache-Control", "no-store");

  // Validate cron secret
  const authorization = req.headers.authorization;

  if (!CRON_SECRET || authorization !== `Bearer ${CRON_SECRET}`) {
    return res.status(401).json({
      success: false,
      message: "Unauthorized",
    });
  }

  try {
    // Run both checks independently and simultaneously
    const [mongoResult, redisResult] = await Promise.allSettled([
      checkMongoDB(),
      checkRedis(),
    ]);

    const mongoHealthy = mongoResult.status === "fulfilled";
    const redisHealthy = redisResult.status === "fulfilled";

    const healthy = mongoHealthy && redisHealthy;

    // MongoDB error logging
    if (!mongoHealthy) {
      console.error(
        "[CRON] MongoDB health check failed:",
        mongoResult.reason.message,
      );
    }

    // Redis error logging
    if (!redisHealthy) {
      console.error(
        "[CRON] Redis health check failed:",
        redisResult.reason.message,
      );
    }

    // Successful health check
    if (healthy) {
      console.log(
        `[CRON] MongoDB & Redis health check successful at ${new Date().toISOString()}`,
      );
    }

    return res.status(healthy ? 200 : 503).json({
      success: healthy,
      message: healthy
        ? "All services are healthy"
        : "One or more services are unavailable",

      services: {
        mongodb: mongoHealthy ? "Healthy" : "Unhealthy",
        redis: redisHealthy ? "Healthy" : "Unhealthy",
      },

      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[CRON] Health check failed:", error.message);

    return res.status(500).json({
      success: false,
      message: "Internal server error",
      timestamp: new Date().toISOString(),
    });
  }
});

app.use(userAgent.express());

app.use((req, res, next) => {
  if (
    req.useragent.isBot ||
    !req.useragent.browser ||
    req.useragent.browser.toLowerCase() === "unknown"
  ) {
    return res.status(403).send("Browsers only");
  }

  next();
});

app.use(rateLimiter);

app.use((req, res, next) => {
  // Allow preflight requests
  if (req.method === "OPTIONS") {
    return next();
  }

  const origin = req.headers.origin;

  if (!origin || origin !== allowedOrigin) {
    return res.status(403).json({
      error: "Access denied. Invalid Origin.",
    });
  }

  next();
});

app.use(
  cors({
    origin: allowedOrigin,
    credentials: true,
    optionsSuccessStatus: 200,
  }),
);

app.use("/", homeRoute);
app.use("/api/user", userRouter);
app.use("/api/blogs", blogsRoutes);
app.use("/api/comments", commentRoutes);

async function runServer() {
  try {
    if (!DB_URL) {
      throw new Error("DB_URL is missing");
    }

    if (!CRON_SECRET) {
      console.warn("CRON_SECRET is missing. Health endpoint is disabled.");
    }

    await mongoose.connect(DB_URL);

    console.log("MongoDB connected successfully");

    app.listen(PORT, () => {
      console.log(`Server started on PORT ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

runServer();
