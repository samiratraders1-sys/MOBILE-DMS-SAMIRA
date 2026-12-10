import express from "express";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import dotenv from "dotenv";
import fs from "fs";

dotenv.config();

let aiClient: GoogleGenAI | null = null;

function getAIClient(): GoogleGenAI {
  if (!aiClient) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error("GEMINI_API_KEY environment variable is required");
    }
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
  }
  return aiClient;
}

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: "10mb" }));

  // API Routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  // Direct Enterprise Document Downloads (bypasses SPA/SW fallback, no redirects)
  const BLUEPRINT_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Final_Architecture_Blueprint_v1.0";
  const BPD_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Business_Process_Documentation_v1.0";
  const LPM_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Complete_Ledger_Posting_Matrix_v1.0";
  const DBS_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Database_Build_Specification_v1.0";
  const PBP_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_PostgreSQL_Build_Package_Plan_v1.0";
  const POA_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Prisma_ORM_Architecture_v1.0";
  const NBA_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_NestJS_Backend_Architecture_v1.0";
  const BDR_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_Backend_Development_Roadmap_v1.0";
  const ETL_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_ETL_Migration_Runbook_v1.0";
  const QA_BASE = "MOBILE-DMS-SAMIRA_Enterprise_ERP_QA_and_UAT_Test_Strategy_v1.0";
  const DOC_MIME: Record<string, string> = {
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    pdf: "application/pdf",
    zip: "application/zip",
  };

  const serveDownloadFile = (baseName: string, ext: "docx" | "pdf" | "zip", res: express.Response) => {
    const fileName = `${baseName}.${ext}`;
    const candidates = [
      path.join(process.cwd(), "public", "downloads", fileName),
      path.join(process.cwd(), "docs", fileName),
    ];
    const targetPath = candidates.find((p) => fs.existsSync(p));
    if (!targetPath) {
      return res.status(404).json({ error: `Document file not found: ${fileName}` });
    }
    res.setHeader("Content-Type", DOC_MIME[ext]);
    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("X-Content-Type-Options", "nosniff");
    return res.sendFile(targetPath);
  };

  app.get("/api/downloads/blueprint.docx", (_req, res) => serveDownloadFile(BLUEPRINT_BASE, "docx", res));
  app.get("/api/downloads/blueprint.pdf", (_req, res) => serveDownloadFile(BLUEPRINT_BASE, "pdf", res));
  app.get("/api/downloads/blueprint.zip", (_req, res) => serveDownloadFile(BLUEPRINT_BASE, "zip", res));

  app.get("/api/downloads/business-process.docx", (_req, res) => serveDownloadFile(BPD_BASE, "docx", res));
  app.get("/api/downloads/business-process.pdf", (_req, res) => serveDownloadFile(BPD_BASE, "pdf", res));
  app.get("/api/downloads/business-process.zip", (_req, res) => serveDownloadFile(BPD_BASE, "zip", res));

  app.get("/api/downloads/ledger-matrix.docx", (_req, res) => serveDownloadFile(LPM_BASE, "docx", res));
  app.get("/api/downloads/ledger-matrix.pdf", (_req, res) => serveDownloadFile(LPM_BASE, "pdf", res));
  app.get("/api/downloads/ledger-matrix.zip", (_req, res) => serveDownloadFile(LPM_BASE, "zip", res));

  app.get("/api/downloads/database-spec.docx", (_req, res) => serveDownloadFile(DBS_BASE, "docx", res));
  app.get("/api/downloads/database-spec.pdf", (_req, res) => serveDownloadFile(DBS_BASE, "pdf", res));
  app.get("/api/downloads/database-spec.zip", (_req, res) => serveDownloadFile(DBS_BASE, "zip", res));

  app.get("/api/downloads/build-package-plan.docx", (_req, res) => serveDownloadFile(PBP_BASE, "docx", res));
  app.get("/api/downloads/build-package-plan.pdf", (_req, res) => serveDownloadFile(PBP_BASE, "pdf", res));
  app.get("/api/downloads/build-package-plan.zip", (_req, res) => serveDownloadFile(PBP_BASE, "zip", res));

  app.get("/api/downloads/prisma-architecture.docx", (_req, res) => serveDownloadFile(POA_BASE, "docx", res));
  app.get("/api/downloads/prisma-architecture.pdf", (_req, res) => serveDownloadFile(POA_BASE, "pdf", res));
  app.get("/api/downloads/prisma-architecture.zip", (_req, res) => serveDownloadFile(POA_BASE, "zip", res));

  app.get("/api/downloads/nestjs-architecture.docx", (_req, res) => serveDownloadFile(NBA_BASE, "docx", res));
  app.get("/api/downloads/nestjs-architecture.pdf", (_req, res) => serveDownloadFile(NBA_BASE, "pdf", res));
  app.get("/api/downloads/nestjs-architecture.zip", (_req, res) => serveDownloadFile(NBA_BASE, "zip", res));

  app.get("/api/downloads/backend-roadmap.docx", (_req, res) => serveDownloadFile(BDR_BASE, "docx", res));
  app.get("/api/downloads/backend-roadmap.pdf", (_req, res) => serveDownloadFile(BDR_BASE, "pdf", res));
  app.get("/api/downloads/backend-roadmap.zip", (_req, res) => serveDownloadFile(BDR_BASE, "zip", res));

  app.get("/api/downloads/etl-runbook.docx", (_req, res) => serveDownloadFile(ETL_BASE, "docx", res));
  app.get("/api/downloads/etl-runbook.pdf", (_req, res) => serveDownloadFile(ETL_BASE, "pdf", res));
  app.get("/api/downloads/etl-runbook.zip", (_req, res) => serveDownloadFile(ETL_BASE, "zip", res));

  app.get("/api/downloads/qa-strategy.docx", (_req, res) => serveDownloadFile(QA_BASE, "docx", res));
  app.get("/api/downloads/qa-strategy.pdf", (_req, res) => serveDownloadFile(QA_BASE, "pdf", res));
  app.get("/api/downloads/qa-strategy.zip", (_req, res) => serveDownloadFile(QA_BASE, "zip", res));

  app.get(`/downloads/${BLUEPRINT_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(BLUEPRINT_BASE, ext, res);
  });

  app.get(`/downloads/${BPD_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(BPD_BASE, ext, res);
  });

  app.get(`/downloads/${LPM_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(LPM_BASE, ext, res);
  });

  app.get(`/downloads/${DBS_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(DBS_BASE, ext, res);
  });

  app.get(`/downloads/${PBP_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(PBP_BASE, ext, res);
  });

  app.get(`/downloads/${POA_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(POA_BASE, ext, res);
  });

  app.get(`/downloads/${NBA_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(NBA_BASE, ext, res);
  });

  app.get(`/downloads/${BDR_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(BDR_BASE, ext, res);
  });

  app.get(`/downloads/${ETL_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(ETL_BASE, ext, res);
  });

  app.get(`/downloads/${QA_BASE}.:ext(docx|pdf|zip)`, (req, res) => {
    const ext = req.params.ext as "docx" | "pdf" | "zip";
    return serveDownloadFile(QA_BASE, ext, res);
  });

  app.post("/api/log-error", (req, res) => {
    console.error("=== CLIENT-SIDE RUNTIME ERROR ===");
    console.error(JSON.stringify(req.body, null, 2));
    console.error("=================================");
    try {
      const logLine = `[${new Date().toISOString()}] ${JSON.stringify(req.body, null, 2)}\n\n`;
      fs.appendFileSync(path.join(process.cwd(), "client_errors.log"), logLine);
    } catch (err) {
      console.error("Failed to write client_errors.log:", err);
    }
    res.json({ ok: true });
  });

  // Forecasting endpoint
  app.post("/api/forecast", async (req, res) => {
    try {
      const { product, summaries } = req.body;
      const prompt = `Analyze this product sales history and suggest an optimal reorder quantity.
      Product: ${JSON.stringify(product)}
      Sales History: ${JSON.stringify(summaries)}
      Return only the suggested quantity as a simple number.`;
      
      const ai = getAIClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
      });

      const qty = parseInt(response.text || "0");
      res.json({ suggestedQuantity: isNaN(qty) ? 0 : qty });
    } catch (error) {
      console.error("Forecast AI Error:", error);
      res.status(500).json({ error: "AI forecasting failed" });
    }
  });

  // AI Business Insights / Advice endpoint
  app.post("/api/ai/insights", async (req, res) => {
    try {
      const { data } = req.body;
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

      const ai = getAIClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: prompt,
      });

      res.json({ insight: response.text || "দুঃখিত, এই মুহূর্তে পরামর্শ জেনারেট করা সম্ভব হয়নি।" });
    } catch (error: any) {
      console.error("AI Insights Error:", error);
      res.status(500).json({ error: "AI insights generation failed" });
    }
  });

  // AI OCR Document processing (Invoice / Challan)
  app.post("/api/ai/ocr", async (req, res) => {
    try {
      const { image, mimeType = "image/jpeg" } = req.body;
      if (!image) {
        return res.status(400).json({ error: "Image data is required" });
      }

      // Remove header if present (e.g. data:image/jpeg;base64,)
      const base64Data = image.replace(/^data:image\/\w+;base64,/, "");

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

      const ai = getAIClient();
      const response = await ai.models.generateContent({
        model: "gemini-3.5-flash",
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: mimeType,
                data: base64Data,
              }
            },
            {
              text: prompt
            }
          ]
        },
        config: {
          responseMimeType: "application/json",
        }
      });

      let jsonText = response.text || "{}";
      // Clean up markdown block code formatting if returned
      jsonText = jsonText.replace(/```json/g, "").replace(/```/g, "").trim();
      
      const parsedData = JSON.parse(jsonText);
      res.json({ success: true, data: parsedData });
    } catch (error: any) {
      console.error("OCR AI Error:", error);
      res.status(500).json({ error: "OCR processing failed", details: error.message });
    }
  });

  // Vite integration
  if (process.env.NODE_ENV !== "production") {
    const importDynamic = new Function("specifier", "return import(specifier)");
    const { createServer: createViteServer } = await importDynamic("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
