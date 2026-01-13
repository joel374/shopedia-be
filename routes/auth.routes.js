const express = require("express");
const router = express.Router();
const { registerController } = require("../controllers/register.controller");
const { body } = require("express-validator");
const { authController } = require("../controllers/auth.controller");
const { verifyToken } = require("../middlewares/auth.middleware");
const {
  validateRegisterEmail,
  validateRegisterPassword,
} = require("../middlewares/validator.middleware");

router.post(
  "/registerEmail",
  validateRegisterEmail,
  registerController.sendEmailRegister
);
router.post(
  "/registerPassword",
  validateRegisterPassword,
  registerController.makePassword
);
router.post(
  "/loginSocialMedia",
  validateRegisterEmail,
  registerController.loginWithSocialMedia
);

router.post("/request-reset-password", authController.requestResetPassword);
router.patch(
  "/confirm-reset-password",
  body("newPassword", "Password not strong enough").isStrongPassword({
    minLength: 8,
    minNumbers: 1,
    minUppercase: 1,
    minSymbols: 1,
    minLowercase: 1,
  }),
  authController.inputNewPassword
);

router.post("/login", authController.loginUser);
router.get("/refresh-token", verifyToken, authController.refreshToken);
router.post("/loginSocialMedia", authController.loginWithSocialMedia);
module.exports = router;
