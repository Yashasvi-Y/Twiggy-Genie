import { Schema, model, type Document, type Types } from "mongoose";

export interface PendingOrderConfirmation {
  confirmationId: string;
  total: number;
  expiresAt: Date;
  requiresHighValueReconfirm: boolean;
  userBudget: number | null;
  exceedsUserBudget: boolean;
  budgetConfirmed: boolean;
}

export interface IConversation extends Document {
  userId: Types.ObjectId;
  title: string;
  pendingConfirmation: PendingOrderConfirmation | null;
  createdAt: Date;
  updatedAt: Date;
}

const pendingConfirmationSchema = new Schema<PendingOrderConfirmation>(
  {
    confirmationId: { type: String, required: true },
    total: { type: Number, required: true, min: 0 },
    expiresAt: { type: Date, required: true },
    requiresHighValueReconfirm: { type: Boolean, required: true },
    userBudget: { type: Number, min: 1, default: null },
    exceedsUserBudget: { type: Boolean, default: false },
    budgetConfirmed: { type: Boolean, default: false },
  },
  { _id: false }
);

const conversationSchema = new Schema<IConversation>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    title: { type: String, trim: true, maxlength: 120, default: "New chat" },
    pendingConfirmation: {
      type: pendingConfirmationSchema,
      default: null,
    },
  },
  { timestamps: true, collection: "conversations" }
);

conversationSchema.index({ userId: 1, updatedAt: -1 });

export const Conversation = model<IConversation>(
  "Conversation",
  conversationSchema
);
