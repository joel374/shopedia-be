const express = require("express")
const router = express.Router()
const addressCheckoutController = require("../controllers/addressCheckout.controller")
const { verifyToken } = require("../middlewares/auth.middleware")

router.get(
  "/defaultAddress",
  verifyToken,
  addressCheckoutController.getMainAddress
)
router.get("/allAddress", verifyToken, addressCheckoutController.getAllAddress)
router.post(
  "/addNewAddress",
  verifyToken,
  addressCheckoutController.addNewAddress
)

module.exports = router
