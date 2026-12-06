import mongoose from "mongoose";

const orderItemSchema = new mongoose.Schema(
  {
    itemId: { type: String, required: true },
    itemType: {
      type: String,
      enum: ["product", "plan", "consultation", "event"],
      default: "product",
    },
    title: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPricePaise: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    // Internal unique receipt ID sent to Razorpay (max 40 chars)
    receiptId: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    // Authenticated buyer's Firebase UID
    userId: {
      type: String,
      required: true,
      index: true,
    },
    // Optional seller/organiser ID for marketplace payouts/tracking
    sellerId: {
      type: String,
      index: true,
    },
    items: {
      type: [orderItemSchema],
      required: true,
      validate: [(v) => v.length > 0, "Order must contain at least one item"],
    },
    // Canonical server-computed amount in PAISE (INR * 100)
    amountPaise: {
      type: Number,
      required: true,
      min: 100, // Razorpay minimum is 100 paise (INR 1.00)
    },
    currency: {
      type: String,
      default: "INR",
      uppercase: true,
    },
    // Razorpay identifiers
    razorpayOrderId: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    razorpayPaymentId: {
      type: String,
      unique: true,
      sparse: true,
    },
    razorpaySignature: {
      type: String,
    },
    // Lifecycle state machine
    status: {
      type: String,
      enum: [
        "created",       // Local DB order created before calling Razorpay
        "pending",       // Razorpay order_id generated, awaiting user payment
        "paid",          // Verified via signature or webhook and fulfilled
        "failed",        // Payment failed
        "refund_pending",// Refund initiated
        "refunded",      // Refund completed
      ],
      default: "created",
      index: true,
    },
    fulfilledBy: {
      type: String,
      enum: ["verify_endpoint", "webhook", null],
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
    },
    refundId: {
      type: String,
      default: null,
    },
    paidAt: {
      type: Date,
      default: null,
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

export const Order = mongoose.models.Order || mongoose.model("Order", orderSchema);
