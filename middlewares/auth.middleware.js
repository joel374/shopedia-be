const { validateToken } = require("../lib/jwt");
const logger = require("../lib/logger");

const verifyToken = (req, res, next) => {
  let token = req.headers.authorization;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: "Authorization token required",
    });
  }

  try {
    // Check for Bearer token format
    const parts = token.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer") {
      return res.status(401).json({
        success: false,
        message: "Invalid token format. Use: Bearer <token>",
      });
    }

    token = parts[1];

    const verifiedUser = validateToken(token);

    if (!verifiedUser) {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired token",
      });
    }

    req.user = verifiedUser;
    next();
  } catch (err) {
    logger.error("Token verification error:", err);

    if (err.name === "TokenExpiredError") {
      return res.status(401).json({
        success: false,
        message: "Token has expired",
      });
    }

    if (err.name === "JsonWebTokenError") {
      return res.status(401).json({
        success: false,
        message: "Invalid token",
      });
    }

    return res.status(500).json({
      success: false,
      message: "Authentication error",
    });
  }
};

/**
 * Optional token verification - allows unauthenticated access
 * but attaches user info if token is present
 */
const optionalToken = (req, res, next) => {
  let token = req.headers.authorization;

  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const parts = token.split(" ");
    if (parts.length === 2 && parts[0] === "Bearer") {
      token = parts[1];
      const verifiedUser = validateToken(token);
      req.user = verifiedUser || null;
    } else {
      req.user = null;
    }
    next();
  } catch (err) {
    req.user = null;
    next();
  }
};

/**
 * Check if user has admin role (RoleId: 3)
 */
const requireAdmin = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const db = require("../models");
    const user = await db.User.findByPk(req.user.id);

    if (!user || user.RoleId !== 3) {
      return res.status(403).json({
        success: false,
        message: "Admin access required",
      });
    }

    next();
  } catch (err) {
    logger.error("Admin check error:", err);
    return res.status(500).json({
      success: false,
      message: "Authorization error",
    });
  }
};

/**
 * Check if user has warehouse admin role (RoleId: 2 or 3)
 */
const requireWarehouseAdmin = async (req, res, next) => {
  try {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const db = require("../models");
    const user = await db.User.findByPk(req.user.id);

    if (!user || (user.RoleId !== 2 && user.RoleId !== 3)) {
      return res.status(403).json({
        success: false,
        message: "Warehouse admin access required",
      });
    }

    next();
  } catch (err) {
    logger.error("Warehouse admin check error:", err);
    return res.status(500).json({
      success: false,
      message: "Authorization error",
    });
  }
};

module.exports = {
  verifyToken,
  optionalToken,
  requireAdmin,
  requireWarehouseAdmin,
};
