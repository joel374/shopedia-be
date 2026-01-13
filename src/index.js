const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const compression = require("compression");
const rateLimit = require("express-rate-limit");
const { join } = require("path");
const db = require("../models");
const { verifyToken } = require("../middlewares/auth.middleware");
const { errorHandler, notFoundHandler } = require("../middlewares/error.middleware");
const logger = require("../lib/logger");
const fs = require("fs");
const path = require("path");

dotenv = require("dotenv").config({
  path: path.resolve(__dirname, "../.env"),
});

// Import Routes
const profileRoute = require("../routes/profile.routes");
const authRoute = require("../routes/auth.routes");
const adminWarehouseRoute = require("../routes/adminWarehouse.routes");
const userDataRoute = require("../routes/userData.routes");
const adminCategoriesRoute = require("../routes/adminCategories.routes");
const addressRoute = require("../routes/address.routes");
const stockRoute = require("../routes/stock.routes");
const productRoute = require("../routes/product.routes");
const adminProductRoute = require("../routes/adminProduct.routes");
const shipmentRoute = require("../routes/shipment.routes");
const cartsRoute = require("../routes/carts.routes");
const categoryRoute = require("../routes/category.routes");
const addressCheckoutRoute = require("../routes/addressCheckout.routes");
const userProfileRoute = require("../routes/userProfile.routes");
const transactionsRoute = require("../routes/transactions.routes");
const exportRoute = require("../routes/export.routes");
const stockMutationRoute = require("../routes/stockMutation.routes");
const salesReportRoute = require("../routes/salesReport.routes");
const adminOrderRoute = require("../routes/adminOrder.routes");
const adminOrderHistoryRoute = require("../routes/adminOrderHistory.routes");

const PORT = process.env.PORT || 8000;
const app = express();

// =========================
// Security Middleware
// =========================

// Helmet for security headers
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: false, // Disable for API
}));

// Response compression
app.use(compression());

// Rate limiting - General API
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 1000, // 1000 requests per window
  message: {
    success: false,
    message: "Too many requests, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Rate limiting - Auth endpoints (stricter)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 20, // 20 requests per window
  message: {
    success: false,
    message: "Too many authentication attempts, please try again later.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// Apply rate limiting
app.use("/api/", generalLimiter);
app.use("/api/auth", authLimiter);

// CORS configuration
const corsOptions = {
  origin: process.env.NODE_ENV === "production"
    ? (process.env.WHITELISTED_DOMAIN?.split(",") || [])
    : "*",
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true,
};
app.use(cors(corsOptions));

// Body parser
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Static files
app.use("/api", express.static(path.join(__dirname, ".././public")));
app.use("/api/public", express.static("public"));

// =========================
// API ROUTES
// =========================

// Public routes
app.use("/api/auth", authRoute);
app.use("/api/product", productRoute);
app.use("/api/categories", categoryRoute);
app.use("/api/shipment", shipmentRoute);
app.use("/api/address", addressRoute);
app.use("/api/userData", userDataRoute);

// Protected routes
app.use("/api/admin", verifyToken, adminCategoriesRoute);
app.use("/api/carts", verifyToken, cartsRoute);
app.use("/api/transactions", verifyToken, transactionsRoute);
app.use("/api/profile", verifyToken, profileRoute);
app.use("/api/admin/product", verifyToken, adminProductRoute);
app.use("/api/warehouse", verifyToken, adminWarehouseRoute);
app.use("/api/stock", stockRoute);
app.use("/api/checkoutAddress", addressCheckoutRoute);
app.use("/api/user-profile", verifyToken, userProfileRoute);
app.use("/api/export", verifyToken, exportRoute);
app.use("/api/adminOrder", verifyToken, adminOrderRoute);
app.use("/api/stock-mutation", verifyToken, stockMutationRoute);
app.use("/api/admin/order-history", adminOrderHistoryRoute);
app.use("/api/admin/sales-report", salesReportRoute);

// Health check endpoint
app.get("/api", (req, res) => {
  res.json({
    success: true,
    message: "Shopedia API is running",
    version: "0.1.0",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/greetings", (req, res) => {
  res.status(200).json({
    message: "Hello, Student!",
  });
});

// =========================
// Error Handling
// =========================

// 404 handler for API routes
app.use(notFoundHandler);

// Centralized error handler
app.use(errorHandler);

// =========================
// Client Static Files
// =========================
const clientPath = "../../client/build";
app.use(express.static(join(__dirname, clientPath)));

// Serve the HTML page
app.get("*", (req, res) => {
  res.sendFile(join(__dirname, clientPath, "index.html"));
});

// =========================
// Server Startup
// =========================

const startServer = async () => {
  try {
    // Create public folder if not exists
    if (!fs.existsSync("public")) {
      fs.mkdirSync("public", { recursive: true });
    }

    // Create logs folder if not exists
    if (!fs.existsSync("logs")) {
      fs.mkdirSync("logs", { recursive: true });
    }

    // Database connection
    // By default, only authenticate connection for faster restarts
    // Set SYNC_DB=true in .env to sync database schema (when models change)
    if (process.env.SYNC_DB === "true") {
      await db.sequelize.sync({ alter: true });
      logger.info("Database synced successfully");
    } else {
      await db.sequelize.authenticate();
      logger.info("Database connection established");
    }

    app.listen(PORT, () => {
      logger.info(`APP RUNNING at ${PORT} ✅`);
      console.log(`APP RUNNING at ${PORT} ✅`);
    });
  } catch (error) {
    logger.error("Failed to start server:", error);
    console.error("Failed to start server:", error);
    process.exit(1);
  }
};

startServer();

// Graceful shutdown
process.on("SIGTERM", async () => {
  logger.info("SIGTERM received. Shutting down gracefully...");
  await db.sequelize.close();
  process.exit(0);
});

process.on("SIGINT", async () => {
  logger.info("SIGINT received. Shutting down gracefully...");
  await db.sequelize.close();
  process.exit(0);
});
