import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import mongoose from "mongoose";
import paymentRoutes from "./routes/paymentRoutes.js";
import { handleRazorpayWebhook } from "./controllers/paymentController.js";

const app = express();

// 1. Security headers & CORS
app.use(helmet());
app.use(
  cors({
    origin: process.env.FRONTEND_URL?.split(",") || "*",
    credentials: true,
  })
);

// 2. CRITICAL: Mount Razorpay Webhook with express.raw() BEFORE express.json()!
// Parsing JSON before signature verification alters bytes and breaks HMAC validation.
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  handleRazorpayWebhook
);

// 3. Standard JSON body parser for all other routes
app.use(express.json({ limit: "1mb" }));

// 4. Authenticated payment routes
app.use("/api/payments", paymentRoutes);

// Health check
app.get("/health", (_req, res) => res.json({ status: "ok" }));

// Connect MongoDB & start server
const PORT = process.env.PORT || 5000;
mongoose
  .connect(process.env.MONGO_URI)
  .then(() => {
    console.log("Connected to MongoDB");
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
  })
  .catch((err) => {
    console.error("MongoDB connection failed:", err);
    process.exit(1);
  });
