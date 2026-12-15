import { Router, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { config } from '../config.js';

let aiClient: GoogleGenAI | null = null;

function getAIClient(): GoogleGenAI {
  if (!aiClient) {
    if (!config.geminiApiKey) {
      throw Object.assign(new Error('GEMINI_API_KEY is not configured'), { statusCode: 503 });
    }
    aiClient = new GoogleGenAI({
      apiKey: config.geminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'samira-server' } },
    });
  }
  return aiClient;
}

const MODEL = 'gemini-3.5-flash';

export const aiRouter = Router();

aiRouter.post('/forecast', async (req: Request, res: Response) => {
  try {
    const { product, summaries } = req.body ?? {};
    const prompt = `Analyze this product sales history and suggest an optimal reorder quantity.
      Product: ${JSON.stringify(product)}
      Sales History: ${JSON.stringify(summaries)}
      Return only the suggested quantity as a simple number.`;
    const response = await getAIClient().models.generateContent({
      model: MODEL,
      contents: prompt,
    });
    const qty = parseInt(response.text || '0', 10);
    res.json({ suggestedQuantity: Number.isNaN(qty) ? 0 : qty });
  } catch (error: any) {
    const statusCode = error?.statusCode ?? 500;
    console.error('Forecast AI Error:', error);
    res.status(statusCode).json({ error: 'AI forecasting failed' });
  }
});

aiRouter.post('/insights', async (req: Request, res: Response) => {
  try {
    const { data } = req.body ?? {};
    const { products = [], summaries = [] } = data || {};
    const prompt = `You are an expert distribution business consultant specializing in the Bangladeshi FMCG / distribution sector (specifically local distributor houses, with SRs, DSRs, Routes, and retail shop customers).
Analyze the following high-level stats of "Samira Traders" and provide a highly useful diagnostic report, advisory feedback, and action plans in elegant, professional, clear, and encouraging Bengali.

Data details:
- Number of products in inventory: ${products.length}
- Number of completed/open route settlement summaries: ${summaries.length}
- Sample Products (up to 5): ${JSON.stringify(products.slice(0, 5))}
- Sample Settlements (up to 5): ${JSON.stringify(summaries.slice(0, 5))}

Provide your output under these distinct headings using neat paragraph blocks:
১. সার্বিক ব্যবসা মূল্যায়ন (Core business evaluation)
২. সেলস ও রুট পারফরম্যান্স (Route sales evaluation & practical improvements)
৩. ইনভেন্টরি ও প্রোডাক্ট মুভমেন্ট (Stock rotation & management advice)
৪. ডিএসআর এবং এসআরদের দক্ষতা বৃদ্ধি (Empowering SRs and DSRs to boost conversion)

Ensure the language is encouraging, professional, and directly actionable. Direct the user as "আপনি". Have no technical programming jargon, talk like a warm expert business friend who understands local Bangladeshi distribution business challenges.`;
    const response = await getAIClient().models.generateContent({
      model: MODEL,
      contents: prompt,
    });
    res.json({ insight: response.text || 'দুঃখিত, এই মুহূর্তে পরামর্শ জেনারেট করা সম্ভব হয়নি।' });
  } catch (error: any) {
    const statusCode = error?.statusCode ?? 500;
    console.error('AI Insights Error:', error);
    res.status(statusCode).json({ error: 'AI insights generation failed' });
  }
});

aiRouter.post('/ocr', async (req: Request, res: Response) => {
  try {
    const { image, mimeType = 'image/jpeg' } = req.body ?? {};
    if (!image || typeof image !== 'string') {
      res.status(400).json({ error: 'Image data is required' });
      return;
    }
    const base64Data = image.replace(/^data:image\/\w+;base64,/, '');
    const prompt = `You are a professional DMS OCR document processor. Extract details from this Bangladeshi FMCG/distribution physical sales invoice or supplier delivery challan.
      Analyze the text on the document. Extract the following fields as JSON:
      {
        "invoiceNumber": "string or empty",
        "date": "YYYY-MM-DD or empty",
        "partyName": "string or empty",
        "items": [
          {
            "productName": "string",
            "quantity": number,
            "rate": number,
            "total": number
          }
        ],
        "grandTotal": number,
        "documentType": "invoice" | "challan" | "unknown"
      }
      Provide ONLY the raw JSON block. No markdown, no triple backticks, and no conversation.`;
    const response = await getAIClient().models.generateContent({
      model: MODEL,
      contents: {
        parts: [
          { inlineData: { mimeType, data: base64Data } },
          { text: prompt },
        ],
      },
      config: { responseMimeType: 'application/json' },
    });
    let jsonText = (response.text || '{}').replace(/```json/g, '').replace(/```/g, '').trim();
    res.json({ success: true, data: JSON.parse(jsonText) });
  } catch (error: any) {
    const statusCode = error?.statusCode ?? 500;
    console.error('OCR AI Error:', error);
    res.status(statusCode).json({ error: 'OCR processing failed', details: error?.message });
  }
});
