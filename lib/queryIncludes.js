/**
 * Reusable Sequelize include configurations
 * Prevents code duplication across controllers
 */

const db = require('../models');

// Product with images and stock
const productWithDetails = () => ({
  model: db.Product,
  include: [
    { model: db.Image_Url },
    { model: db.Total_Stock },
  ],
});

// Product with images only
const productWithImages = () => ({
  model: db.Product,
  include: [{ model: db.Image_Url }],
});

// Product with category and images
const productWithCategoryAndImages = () => ({
  model: db.Product,
  include: [
    { model: db.Category },
    { model: db.Image_Url },
  ],
});

// Transaction item with product details
const transactionItemWithProduct = () => ({
  model: db.TransactionItem,
  include: [productWithDetails()],
});

// Transaction item with product and images
const transactionItemWithProductImages = () => ({
  model: db.TransactionItem,
  include: [productWithImages()],
});

// Full transaction details
const fullTransactionDetails = () => [
  transactionItemWithProduct(),
  { model: db.Order_status },
  { model: db.Address },
];

// Cart with product details
const cartWithProductDetails = () => ({
  model: db.Product,
  include: [
    { model: db.Image_Url },
    { model: db.Total_Stock },
  ],
});

// User basic info
const userBasicInfo = () => ({
  model: db.User,
  attributes: ['id', 'username', 'email'],
});

// Warehouse with user
const warehouseWithUser = () => ({
  model: db.Warehouse,
  include: [{ model: db.User }],
});

// Transaction list for admin
const adminTransactionIncludes = () => [
  { model: db.User },
  { model: db.Order_status },
  { model: db.Payment_status },
  { model: db.Warehouse },
];

module.exports = {
  productWithDetails,
  productWithImages,
  productWithCategoryAndImages,
  transactionItemWithProduct,
  transactionItemWithProductImages,
  fullTransactionDetails,
  cartWithProductDetails,
  userBasicInfo,
  warehouseWithUser,
  adminTransactionIncludes,
};
