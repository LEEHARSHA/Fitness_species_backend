import crypto from "crypto";
import { Order } from "../models/Order.js";
import { WebhookEvent } from "../models/WebhookEvent.js";
import { razorpayInstance } from "../config/razorpay.js";
import {
  verifyHmacSignature,
  fulfillOrderAtomically,
  processRefund,
} from "../services/paymentService.js";

/**
 * Replace this lookup with your actual MongoDB Product / Plan / Event models.
 * NEVER accept prices directly from the frontend!
 */
async function calculateCanonicalCart(items) {
  // Example: Fetch real prices from DB based on item.itemId and item.itemType
  // const product = await Product.findById(item.itemId);
  // if (!product || !product.isActive) throw new Error("Item unavailable");
  // if (product.stock < item.quantity) throw new Error("Insufficient stock");

  let totalPaise = 0;
  const normalizedItems = [];
  

  for (const item of items) {
    const qty = Number(item.quantity);
    if (!item.itemId || !Number.isInteger(qty) || qty < 1 || qty > 50) {
      throw new Error("Invalid item or quantity");
    }

    // TODO: Replace mock lookup with your MongoDB model query:
    // const dbItem = await Product.findById(item.itemId).lean();
    // const unitPriceINR = dbItem.price;
    const unitPriceINR = Number(item.serverVerifiedPriceINR); // <-- REPLACE WITH DB LOOKUP!
    if (!Number.isFinite(unitPriceINR) || unitPriceINR <= 0) {
      throw new Error(`Invalid price configuration for item ${item.itemId}`);
    }

    const unitPricePaise = Math.round(unitPriceINR * 100);
    totalPaise += unitPricePaise * qty;

    normalizedItems.push({
      itemId: String(item.itemId),
      itemType: item.itemType || "product",
      title: String(item.title || "Item"),
      quantity: qty,
      unitPricePaise,
    });
  }

  if (totalPaise < 100) {
    throw new Error("Order total must be at least INR 1.00 (100 paise)");
  }

  return { totalPaise, normalizedItems };
}

/**
 * POST /api/payments/create-order
 * Step 1: Compute canonical amount on server, create Razorpay order, store pending order in DB.
 */
export async function createOrder(req, res) {
  try {
    const { items, sellerId, metadata = {} } = req.body;
    const userId = req.user.uid;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: "Cart items are required" });
    }

    // 1. Compute canonical price strictly on the server
    const { totalPaise, normalizedItems } = await calculateCanonicalCart(items);

    // 2. Generate short unique receipt ID (<= 40 chars required by Razorpay)
    const receiptId = `rcpt_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

    // 3. Create internal DB order first
    const order = await Order.create({
      receiptId,
      userId,
      sellerId: sellerId || null,
      items: normalizedItems,
      amountPaise: totalPaise,
      currency: "INR",
      status: "created",
      metadata,
    });

    // 4. Create Razorpay Order via official Orders API
    const rzpOrder = await razorpayInstance.orders.create({
      amount: totalPaise,
      currency: "INR",
      receipt: receiptId,
      payment_capture: 1, // Ensure automatic capture
      notes: {
        internalOrderId: String(order._id),
        userId,
        sellerId: sellerId || "",
      },
    });

    // 5. Save Razorpay order_id and mark status "pending"
    order.razorpayOrderId = rzpOrder.id;
    order.status = "pending";
    await order.save();

    return res.status(201).json({
      internalOrderId: order._id,
      razorpayOrderId: rzpOrder.id,
      amountPaise: totalPaise,
      currency: "INR",
      keyId: process.env.RAZORPAY_KEY_ID,
      receiptId,
    });
  } catch (err) {
    console.error("[createOrder Error]:", err.message);
    return res.status(400).json({ error: err.message || "Failed to create order" });
  }
}

/**
 * POST /api/payments/verify
 * Step 3: Synchronously verify Razorpay checkout signature against DB's stored order_id.
 */
export async function verifyPayment(req, res) {
  try {
    const { internalOrderId, razorpay_payment_id, razorpay_signature } = req.body;
    const userId = req.user.uid;

    if (!internalOrderId || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ error: "Missing payment verification fields" });
    }

    // 1. Look up canonical order in MongoDB owned by this user
    const order = await Order.findOne({ _id: internalOrderId, userId });
    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    if (!order.razorpayOrderId) {
      return res.status(400).json({ error: "Order has no associated Razorpay order ID" });
    }

    // 2. Verify HMAC-SHA256(db.razorpayOrderId + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
    // CRITICAL: Always use order.razorpayOrderId from DB, NEVER trust client-provided order_id!
    const signedPayload = `${order.razorpayOrderId}|${razorpay_payment_id}`;
    const isValid = verifyHmacSignature(
      signedPayload,
      razorpay_signature,
      process.env.RAZORPAY_KEY_SECRET
    );

    if (!isValid) {
      console.warn(`[SECURITY] Invalid payment signature for order ${order._id} by user ${userId}`);
      return res.status(400).json({ error: "Payment signature verification failed" });
    }

    // 3. Atomically mark paid and run side effects once
    const result = await fulfillOrderAtomically({
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
      source: "verify_endpoint",
    });

    if (result.status === "amount_mismatch") {
      return res.status(400).json({ error: "Paid amount does not match order amount" });
    }

    return res.status(200).json({
      verified: true,
      status: result.order?.status || "paid",
      internalOrderId: order._id,
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId: razorpay_payment_id,
    });
  } catch (err) {
    console.error("[verifyPayment Error]:", err);
    return res.status(500).json({ error: "Internal verification error" });
  }
}

/**
 * POST /api/payments/webhook
 * Step 4: Asynchronous Razorpay Webhook safety net.
 * MUST be mounted with express.raw({ type: "application/json" }) BEFORE express.json()!
 */
export async function handleRazorpayWebhook(req, res) {
  try {
    const signature = req.headers["x-razorpay-signature"];
    const eventId = req.headers["x-razorpay-event-id"];

    if (!signature || !eventId) {
      return res.status(400).send("Missing x-razorpay-signature or x-razorpay-event-id");
    }

    // req.body MUST be a raw Buffer from express.raw()
    if (!Buffer.isBuffer(req.body)) {
      console.error("[Webhook Config Error] req.body is not a Buffer. Mount webhook before express.json()!");
      return res.status(500).send("Webhook misconfigured");
    }

    // 1. Verify webhook HMAC-SHA256 against raw bytes using RAZORPAY_WEBHOOK_SECRET
    const isAuthentic = verifyHmacSignature(
      req.body,
      signature,
      process.env.RAZORPAY_WEBHOOK_SECRET
    );

    if (!isAuthentic) {
      console.warn(`[SECURITY] Invalid webhook signature for event ${eventId}`);
      return res.status(401).send("Invalid webhook signature");
    }

    // 2. Deduplicate event ID (Razorpay retries webhooks if response > 5s or non-2xx)
    const existingEvent = await WebhookEvent.findOne({ eventId });
    if (existingEvent) {
      return res.status(200).json({ status: "duplicate_ignored" });
    }

    const event = JSON.parse(req.body.toString("utf8"));
    const eventType = event.event;
    const paymentEntity = event?.payload?.payment?.entity;
    const refundEntity = event?.payload?.refund?.entity;

    await WebhookEvent.create({
      eventId,
      eventType,
      razorpayOrderId: paymentEntity?.order_id || null,
      razorpayPaymentId: paymentEntity?.id || refundEntity?.payment_id || null,
    });

    // 3. Handle lifecycle events
    switch (eventType) {
      case "order.paid":
      case "payment.captured": {
        if (paymentEntity?.order_id && paymentEntity?.id) {
          await fulfillOrderAtomically({
            razorpayOrderId: paymentEntity.order_id,
            razorpayPaymentId: paymentEntity.id,
            paidAmountPaise: paymentEntity.amount,
            source: "webhook",
          });
        }
        break;
      }

      case "payment.failed": {
        if (paymentEntity?.order_id) {
          await Order.findOneAndUpdate(
            { razorpayOrderId: paymentEntity.order_id, status: "pending" },
            {
              $set: {
                status: "failed",
                failureReason: paymentEntity.error_description || paymentEntity.error_code || "Payment failed",
              },
            }
          );
        }
        break;
      }

      case "refund.processed": {
        if (refundEntity?.payment_id) {
          await Order.findOneAndUpdate(
            { razorpayPaymentId: refundEntity.payment_id },
            {
              $set: {
                status: "refunded",
                refundId: refundEntity.id,
              },
            }
          );
        }
        break;
      }

      default:
        // Acknowledge unhandled events with 200 so Razorpay doesn't keep retrying
        break;
    }

    return res.status(200).json({ status: "ok" });
  } catch (err) {
    console.error("[Webhook Processing Error]:", err);
    // Return 500 only on transient DB/server errors so Razorpay safely retries
    return res.status(500).json({ error: "Webhook processing failed" });
  }
}

/**
 * GET /api/payments/orders/:internalOrderId
 * Allows frontend to poll canonical order status (useful if user closed popup or network blipped)
 */
export async function getOrderStatus(req, res) {
  try {
    const order = await Order.findOne({
      _id: req.params.internalOrderId,
      userId: req.user.uid,
    }).select("receiptId status amountPaise currency razorpayOrderId razorpayPaymentId paidAt failureReason createdAt");

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    return res.json({ order });
  } catch (err) {
    return res.status(400).json({ error: "Invalid order ID" });
  }
}

/**
 * POST /api/payments/refund
 * Seller/Admin refund endpoint
 */
export async function refundOrder(req, res) {
  try {
    const { internalOrderId, amountPaise, reason } = req.body;
    // TODO: Add role check (e.g., if (req.user.role !== "admin" && req.user.role !== "seller") return res.status(403)...)
    const refund = await processRefund({ internalOrderId, amountPaise, reason });
    return res.json({ status: "refund_initiated", refund });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
}
