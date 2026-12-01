import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";

// Model ids live ONLY in this file. Check current free model names in each provider console.
const google = createGoogleGenerativeAI({ apiKey: process.env.GEMINI_API_KEY });
const groq = createGroq({ apiKey: process.env.GROQ_API_KEY });

export const geminiFlash = google("gemini-2.5-flash");
export const groqFast = groq("llama-3.1-8b-instant");
export const groqBig = groq("llama-3.3-70b-versatile");
