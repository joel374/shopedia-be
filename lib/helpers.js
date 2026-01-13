/**
 * Helper utilities for the Shopedia backend
 */

/**
 * Calculate Haversine distance between two coordinates
 * @param {number} lat1 - Latitude of first point
 * @param {number} lon1 - Longitude of first point
 * @param {number} lat2 - Latitude of second point
 * @param {number} lon2 - Longitude of second point
 * @returns {number} Distance in kilometers
 */
const toRad = (value) => (value * Math.PI) / 180;

const calcDistance = (lat1, lon1, lat2, lon2) => {
  const R = 6371; // Earth's radius in km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const radLat1 = toRad(lat1);
  const radLat2 = toRad(lat2);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(radLat1) * Math.cos(radLat2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

/**
 * Determine if stock increased or decreased
 * @param {number} stockBefore - Stock before change
 * @param {number} stockAfter - Stock after change
 * @returns {boolean} true if increased, false if decreased
 */
const isStockIncreased = (stockBefore, stockAfter) => {
  return stockAfter > stockBefore;
};

/**
 * Build dynamic WHERE clause for Sequelize
 * @param {Object} filters - Object containing filter parameters
 * @returns {Object} Sequelize WHERE clause
 */
const buildWhereClause = (filters) => {
  const where = {};
  
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') {
      if (typeof value === 'number' && !isNaN(value) && value > 0) {
        where[key] = value;
      } else if (typeof value === 'string' && value.trim()) {
        where[key] = value;
      } else if (typeof value === 'boolean') {
        where[key] = value;
      }
    }
  });
  
  return where;
};

/**
 * Standard API response formatter
 */
const apiResponse = {
  success: (res, message, data = null, statusCode = 200) => {
    const response = { success: true, message };
    if (data !== null) {
      response.data = data;
    }
    return res.status(statusCode).json(response);
  },
  
  error: (res, message, statusCode = 500, details = null) => {
    const response = { success: false, message };
    if (details && process.env.NODE_ENV !== 'production') {
      response.details = details;
    }
    return res.status(statusCode).json(response);
  },
  
  paginated: (res, message, data, count, page, limit) => {
    return res.status(200).json({
      success: true,
      message,
      data,
      dataCount: count,
      currentPage: page,
      totalPages: Math.ceil(count / limit),
    });
  },
};

/**
 * Sanitize user input for safe usage
 * @param {string} input - User input string
 * @returns {string} Sanitized string
 */
const sanitizeInput = (input) => {
  if (typeof input !== 'string') return input;
  return input.replace(/[<>\"\'\\;]/g, '');
};

/**
 * Parse and validate pagination parameters
 * @param {Object} query - Request query object
 * @returns {Object} Validated pagination params
 */
const parsePagination = (query) => {
  const _limit = Math.min(Math.max(parseInt(query._limit) || 10, 1), 100);
  const _page = Math.max(parseInt(query._page) || 1, 1);
  const _sortBy = sanitizeInput(query._sortBy) || 'id';
  const _sortDir = ['ASC', 'DESC'].includes(query._sortDir?.toUpperCase()) 
    ? query._sortDir.toUpperCase() 
    : 'ASC';
  
  return {
    _limit,
    _page,
    _sortBy,
    _sortDir,
    offset: (_page - 1) * _limit,
  };
};

module.exports = {
  calcDistance,
  isStockIncreased,
  buildWhereClause,
  apiResponse,
  sanitizeInput,
  parsePagination,
  toRad,
};
