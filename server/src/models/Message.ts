import { Schema, model, type Document, type Types } from "mongoose";

export type GenieMessageRole = "user" | "assistant" | "tool";

export interface IGenieMessage extends Document {
  conversationId: Types.ObjectId;
  userId: Types.ObjectId;
  role: GenieMessageRole;
  content: string;
  toolName?: string;
  data?: Record<string, unknown>;
  createdAt: Date;
}

const messageSchema = new Schema<IGenieMessage>(
  {
    conversationId: {
      type: Schema.Types.ObjectId,
      ref: "Conversation",
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    role: {
      type: String,
      enum: ["user", "assistant", "tool"],
      required: true,
    },
    content: { type: String, required: true, maxlength: 100_000 },
    toolName: { type: String, maxlength: 80 },
    data: { type: Schema.Types.Mixed },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: "messages" }
);

messageSchema.index({ conversationId: 1, createdAt: 1 });
messageSchema.index({ conversationId: 1, userId: 1, role: 1, toolName: 1 });

export const GenieMessage = model<IGenieMessage>("GenieMessage", messageSchema);
