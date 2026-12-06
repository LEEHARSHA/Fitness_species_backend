import crypto from "crypto";
import { Order } from "../models/Order.js";
import { razorpayInstance } from "../config/razorpay.js";

/**
 * Constant-time HMAC-SHA256 signature verification to prevent timing side-channel attacks.
 */
export function verifyHmacSignature(payload, receivedSignature, secret) {
  if (!payload || !receivedSignature || !secret) return false;

  const expectedSignature = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedSignature, "utf8");
  const receivedBuf = Buffer.from(String(receivedSignature), "utf8");

  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Atomic, idempotent order fulfillment.
 * Safe to call concurrently from both POST /api/payments/verify and POST /api/payments/webhook.
 * Only the first caller transitions status from "pending" -> "paid" and triggers side effects.
 */
export async function fulfillOrderAtomically({
  razorpayOrderId,
  razorpayPaymentId,
  razorpaySignature = null,
  paidAmountPaise = undefined,
  source = "verify_endpoint",
}) {
  if (!razorpayOrderId || !razorpayPaymentId) {
    throw new Error("razorpayOrderId and razorpayPaymentId are required for fulfillment");
  }

  const filter = {
    razorpayOrderId,
    status: "pending", // Atomic lock: prevents double fulfillment
  };

  // If webhook/API supplies paid amount, enforce exact match against server-computed amount
  if (typeof paidAmountPaise === "number") {
    filter.amountPaise = paidAmountPaise;
  }

  const update = {
    $set: {
      status: "paid",
      razorpayPaymentId,
      fulfilledBy: source,
      paidAt: new Date(),
      ...(razorpaySignature ? { razorpaySignature } : {}),
    },
  };

  const updatedOrder = await Order.findOneAndUpdate(filter, update, { new: true });

  if (!updatedOrder) {
    // Check why update did not match (already paid vs amount mismatch vs missing order)
    const existing = await Order.findOne({ razorpayOrderId });
    if (!existing) {
      return { status: "not_found", order: null };
    }
    if (existing.status === "paid") {
      return { status: "already_paid", order: existing };
    }
    if (typeof paidAmountPaise === "number" && existing.amountPaise !== paidAmountPaise) {
      console.error(
        `[SECURITY ALERT] Amount mismatch for ${razorpayOrderId}: expected ${existing.amountPaise}, got ${paidAmountPaise}`
      );
      return { status: "amount_mismatch", order: existing };
    }
    return { status: "skipped", order: existing };
  }

  // =========================================================================
  // RUN ONE-TIME POST-PAYMENT SIDE EFFECTS HERE
  // Because findOneAndUpdate succeeded atomically, this block runs ONCE.
  // Examples:
  //   - Decrement product stock in Seller Portal
  //   - Activate subscription / book consultation / issue event ticket
  //   - Credit seller ledger balance
  //   - Send confirmation email / notification
  // =========================================================================
  await runPostPaymentSideEffects(updatedOrder);

  return { status: "fulfilled", order: updatedOrder };
}

async function runPostPaymentSideEffects(order) {
  // Replace with your domain-specific fulfillment calls:
  // e.g., await InventoryService.decrementStock(order.items);
  // e.g., await SellerLedger.credit(order.sellerId, order.amountPaise, order._id);
  console.log(`[FULFILLED] Order ${order.receiptId} (${order.razorpayOrderId}) paid INR ${order.amountPaise / 100}`);
}

/**
 * Initiates a full or partial refund safely from the backend (Admin/Seller action).
 */
export async function processRefund({ internalOrderId, amountPaise = null, reason = "Requested by seller/admin" }) {
  const order = await Order.findById(internalOrderId);
  if (!order) throw new Error("Order not found");
  if (order.status !== "paid") throw new Error(`Cannot refund order in status: ${order.status}`);
  if (!order.razorpayPaymentId) throw new Error("Missing razorpayPaymentId on paid order");

  const refundAmount = amountPaise ?? order.amountPaise;
  if (refundAmount <= 0 || refundAmount > order.amountPaise) {
    throw new Error("Invalid refund amount");
  }

  const refund = await razorpayInstance.payments.refund(order.razorpayPaymentId, {
    amount: refundAmount,
    speed: "normal",
    notes: {
      internalOrderId: String(order._id),
      receiptId: order.receiptId,
      reason,
    },
  });

  order.status = "refund_pending";
  order.refundId = refund.id;
  order.metadata = { ...order.metadata, refundReason: reason, refundAmountPaise: refundAmount };
  await order.save();

  return refund;
}
