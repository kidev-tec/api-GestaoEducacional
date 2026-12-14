-- F3-1 — matrículas (course_enrollments) e contratos versionados (contracts).
-- A tabela legacy `enrollments` (001_init, fluxo checkout/offer) permanece INTACTA:
-- usada por repositories/class/attendance/commission/subscription-transition.
-- Padrão do repo: FKs compostas incluem tenant_id; ADD CONSTRAINT sempre guardado
-- por DO block (2ª passada do startTestDb prova idempotência).
-- F3-A01: class_id com FK composta (tenant_id, class_id) → classes — criação com
-- turma de outro tenant cai em 23503 → 422 tipado, nunca aceita silenciosa.
-- F3-A02: guardian com ON DELETE RESTRICT — SET NULL numa FK composta tenta
-- anular tenant_id (NOT NULL) e explode com 23502 confuso; RESTRICT é a semântica
-- coerente com tenant_id obrigatório.
CREATE TABLE IF NOT EXISTS course_enrollments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  unit_id UUID,
  person_id UUID NOT NULL,
  guardian_person_id UUID,
  course_id UUID NOT NULL,
  class_id UUID,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','SUSPENDED','ENDED','CANCELED')),
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, person_id) REFERENCES people(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_course_enrollments_guardian
    FOREIGN KEY (tenant_id, guardian_person_id) REFERENCES people(tenant_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (tenant_id, course_id) REFERENCES courses(tenant_id, id) ON DELETE RESTRICT,
  CONSTRAINT fk_course_enrollments_class
    FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_course_enrollments_tenant ON course_enrollments (tenant_id);

-- F3-A01 (BDs já criados com 029 anterior): adiciona FK composta de class_id se ausente.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
    WHERE c.conrelid = 'course_enrollments'::regclass
      AND c.contype = 'f' AND a.attname = 'class_id'
  ) THEN
    ALTER TABLE course_enrollments ADD CONSTRAINT fk_course_enrollments_class
      FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id) ON DELETE RESTRICT;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- F3-A02 (BDs já criados com 029 anterior): troca FK de guardian de SET NULL p/ RESTRICT.
DO $$
DECLARE fkname text;
BEGIN
  SELECT c.conname INTO fkname
  FROM pg_constraint c
  JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
  WHERE c.conrelid = 'course_enrollments'::regclass
    AND c.contype = 'f' AND a.attname = 'guardian_person_id' AND c.confdeltype = 'a';
  IF fkname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE course_enrollments DROP CONSTRAINT %I', fkname);
    ALTER TABLE course_enrollments ADD CONSTRAINT fk_course_enrollments_guardian
      FOREIGN KEY (tenant_id, guardian_person_id) REFERENCES people(tenant_id, id) ON DELETE RESTRICT;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS contracts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  enrollment_id UUID NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  terms JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','SUPERSEDED','CANCELED')),
  signed_by TEXT,
  signed_at TIMESTAMPTZ,
  signed_via TEXT,
  cancel_reason TEXT,
  superseded_by UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (enrollment_id, version),
  FOREIGN KEY (tenant_id, enrollment_id) REFERENCES course_enrollments(tenant_id, id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS idx_contracts_tenant_enrollment ON contracts (tenant_id, enrollment_id);
-- Invariante dura no banco: no máximo UMA versão ACTIVE por enrollment.
CREATE UNIQUE INDEX IF NOT EXISTS uq_contracts_one_active_per_enrollment
  ON contracts (tenant_id, enrollment_id) WHERE status = 'ACTIVE';

-- Tuitions ganham vínculo opcional ao contrato (aditivo, sem quebrar leitores existentes).
ALTER TABLE tuitions ADD COLUMN IF NOT EXISTS contract_id UUID;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_tuitions_contract') THEN
    ALTER TABLE tuitions ADD CONSTRAINT fk_tuitions_contract
      FOREIGN KEY (tenant_id, contract_id) REFERENCES contracts(tenant_id, id) ON DELETE RESTRICT
      NOT VALID;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
