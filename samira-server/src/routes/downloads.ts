import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';

const BLUEPRINT_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Final_Architecture_Blueprint_v1.0';
const BPD_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Business_Process_Documentation_v1.0';
const LPM_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Complete_Ledger_Posting_Matrix_v1.0';
const DBS_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Database_Build_Specification_v1.0';
const PBP_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_PostgreSQL_Build_Package_Plan_v1.0';
const POA_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Prisma_ORM_Architecture_v1.0';
const NBA_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_NestJS_Backend_Architecture_v1.0';
const BDR_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_Backend_Development_Roadmap_v1.0';
const ETL_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_ETL_Migration_Runbook_v1.0';
const QA_BASE = 'MOBILE-DMS-SAMIRA_Enterprise_ERP_QA_and_UAT_Test_Strategy_v1.0';

const DOC_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pdf: 'application/pdf',
  zip: 'application/zip',
};

const SEARCH_DIRS = [
  path.join(process.cwd(), 'public', 'downloads'),
  path.join(process.cwd(), 'docs'),
  path.resolve(process.cwd(), '..', 'public', 'downloads'),
  path.resolve(process.cwd(), '..', 'docs'),
];

export const downloadsRouter = Router();

const DOCS: Array<{ key: string; base: string }> = [
  { key: 'blueprint', base: BLUEPRINT_BASE },
  { key: 'business-process', base: BPD_BASE },
  { key: 'ledger-matrix', base: LPM_BASE },
  { key: 'database-spec', base: DBS_BASE },
  { key: 'build-package-plan', base: PBP_BASE },
  { key: 'prisma-architecture', base: POA_BASE },
  { key: 'nestjs-architecture', base: NBA_BASE },
  { key: 'backend-roadmap', base: BDR_BASE },
  { key: 'etl-runbook', base: ETL_BASE },
  { key: 'qa-strategy', base: QA_BASE },
];

function serveDownloadFile(baseName: string, ext: 'docx' | 'pdf' | 'zip', res: Response) {
  const fileName = `${baseName}.${ext}`;
  const targetPath = SEARCH_DIRS.map((dir) => path.join(dir, fileName)).find((p) => fs.existsSync(p));
  if (!targetPath) {
    res.status(404).json({ error: `Document file not found: ${fileName}` });
    return;
  }
  res.setHeader('Content-Type', DOC_MIME[ext]!);
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(targetPath);
}

for (const { key, base } of DOCS) {
  downloadsRouter.get(`/api/downloads/${key}.:ext(docx|pdf|zip)`, (req, res) => {
    serveDownloadFile(base, req.params.ext as 'docx' | 'pdf' | 'zip', res);
  });
  downloadsRouter.get(`/downloads/${base}.:ext(docx|pdf|zip)`, (req, res) => {
    serveDownloadFile(base, req.params.ext as 'docx' | 'pdf' | 'zip', res);
  });
}
