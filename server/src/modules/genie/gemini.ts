import {
  GoogleGenAI,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from "@google/genai";
import { env } from "../../config/env.js";

export interface GeminiModelClient {
  generateContentStream(
    params: GenerateContentParameters
  ): Promise<AsyncGenerator<GenerateContentResponse>>;
}

export function createGeminiClient(): GeminiModelClient {
  if (!env.GEMINI_API_KEY) {
    throw new Error("Gemini is not configured");
  }
  const client = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  return {
    generateContentStream: (params) => client.models.generateContentStream(params),
  };
}
