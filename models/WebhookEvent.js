import mongoose from "mongoose";

/**
 * Stores processed Razorpay webhook x-razorpay-event-id headers
 * to guarantee strict idempotency when Razorpay retries delivery.
 */
const webhookEventSchema = new mongoose.Schema({
  eventId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  eventType: {
    type: String,
    required: true,
  },
  razorpayOrderId: {
    type: String,
    index: true,
  },
  razorpayPaymentId: {
    type: String,
  },
  processedAt: {
    type: Date,
    default: Date.now,
    // Auto-expire event logs after 90 days to keep DB lean
    expires: 60 * 60 * 24 * 90,
  },
});

export const WebhookEvent =
  mongoose.models.WebhookEvent || mongoose.model("WebhookEvent", webhookEventSchema);
