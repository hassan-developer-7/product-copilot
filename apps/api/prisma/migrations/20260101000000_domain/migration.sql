-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('ADMIN', 'VIEWER');

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'ACTIVE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "Operation" AS ENUM ('CREATE_PRODUCT', 'UPDATE_PRODUCT');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ReasonCode" AS ENUM ('USER_REJECTED', 'DUPLICATE_SKU', 'STALE_PRODUCT_VERSION', 'BUSINESS_RULE_VIOLATION', 'APPROVAL_EXPIRED');

-- CreateEnum
CREATE TYPE "Source" AS ENUM ('MANUAL', 'AI_APPROVED', 'SYSTEM');

-- CreateEnum
CREATE TYPE "Outcome" AS ENUM ('SUCCESS', 'DENIED', 'FAILED');

-- CreateEnum
CREATE TYPE "Action" AS ENUM ('LOGIN', 'LOGOUT', 'CREATE_PRODUCT', 'UPDATE_PRODUCT', 'PROPOSE', 'APPROVE', 'REJECT', 'EXPIRE', 'AI_TOOL', 'AI_REQUEST', 'ACCESS');

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" UUID NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category" TEXT NOT NULL,
    "price" DECIMAL(10,2) NOT NULL,
    "stock" INTEGER NOT NULL,
    "status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Approval" (
    "id" UUID NOT NULL,
    "requestedById" UUID NOT NULL,
    "operation" "Operation" NOT NULL,
    "productId" UUID,
    "payload" JSONB NOT NULL,
    "baseVersion" INTEGER,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "resolvedAt" TIMESTAMPTZ(3),
    "result" JSONB,
    "reasonCode" "ReasonCode",
    "correlationId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Approval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "actorId" UUID,
    "productId" UUID,
    "approvalId" UUID,
    "action" "Action" NOT NULL,
    "source" "Source" NOT NULL,
    "outcome" "Outcome" NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reasonCode" TEXT,
    "correlationId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Product_sku_key" ON "Product"("sku");

-- CreateIndex
CREATE INDEX "Product_status_createdAt_id_idx" ON "Product"("status", "createdAt", "id");

-- CreateIndex
CREATE INDEX "Approval_requestedById_status_idx" ON "Approval"("requestedById", "status");

-- CreateIndex
CREATE INDEX "AuditLog_correlationId_idx" ON "AuditLog"("correlationId");

-- CreateIndex
CREATE INDEX "AuditLog_productId_createdAt_idx" ON "AuditLog"("productId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_approvalId_idx" ON "AuditLog"("approvalId");

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Approval" ADD CONSTRAINT "Approval_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "Approval"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "User" ADD CHECK (email = lower(btrim(email)));
ALTER TABLE "Product"
  ADD CHECK (price BETWEEN 0 AND 99999999.99),
  ADD CHECK (stock BETWEEN 0 AND 1000000),
  ADD CHECK (version > 0);
ALTER TABLE "Approval"
  ADD CHECK (("operation" = 'CREATE_PRODUCT' AND "productId" IS NULL AND "baseVersion" IS NULL)
    OR ("operation" = 'UPDATE_PRODUCT' AND "productId" IS NOT NULL AND "baseVersion" IS NOT NULL AND "baseVersion" > 0)),
  ADD CHECK (jsonb_typeof(payload) = 'object'),
  ADD CHECK (
    (status = 'PENDING' AND "resolvedAt" IS NULL AND result IS NULL AND "reasonCode" IS NULL)
    OR (status = 'APPROVED' AND "resolvedAt" IS NOT NULL AND result IS NOT NULL AND jsonb_typeof(result) = 'object' AND "reasonCode" IS NULL)
    OR (status = 'REJECTED' AND "resolvedAt" IS NOT NULL AND result IS NULL AND "reasonCode" IS NOT NULL AND "reasonCode" <> 'APPROVAL_EXPIRED')
    OR (status = 'EXPIRED' AND "resolvedAt" IS NOT NULL AND result IS NULL AND "reasonCode" IS NOT NULL AND "reasonCode" = 'APPROVAL_EXPIRED'));
