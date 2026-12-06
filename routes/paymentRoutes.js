import express from "express";
import rateLimit from "express-rate-limit";
import { requireFirebaseAuth } from "../middleware/auth.js";
import {
  createOrder,
  verifyPayment,
  getOrderStatus,
  refundOrder,
} from "../controllers/paymentController.js";

const router = express.Router();

// Protect payment endpoints against abuse / brute-force
const paymentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many payment requests, please try again shortly." },
});

router.post("/create-order", paymentLimiter, requireFirebaseAuth, createOrder);
router.post("/verify", paymentLimiter, requireFirebaseAuth, verifyPayment);
router.get("/orders/:internalOrderId", requireFirebaseAuth, getOrderStatus);
router.post("/refund", requireFirebaseAuth, refundOrder);

export default router;
