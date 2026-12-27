-- Production PostgreSQL + pgvector Schema for IB DESIGN AI
-- Use this when deploying from local SQLite development to your own server.
-- Requires: PostgreSQL 15+ and pgvector extension (`CREATE EXTENSION vector;`).

CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Schools & Multi-Tenant Isolation
CREATE TABLE IF NOT EXISTS schools (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    code TEXT UNIQUE NOT NULL,
    settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Users & Role-Based Access Control
-- Roles: super_admin | school_admin | design_coordinator | design_teacher | student
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN (
        'super_admin', 'school_admin', 'design_coordinator', 'design_teacher', 'student'
    )),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Classes & Enrollment
CREATE TABLE IF NOT EXISTS classes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    teacher_id UUID REFERENCES users(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
    academic_year TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS class_enrollments (
    class_id UUID NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (class_id, student_id)
);

-- 4. Design Projects & ePortfolios
CREATE TABLE IF NOT EXISTS design_projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    class_id UUID REFERENCES classes(id) ON DELETE SET NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    theme TEXT DEFAULT '',
    myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
    global_context TEXT DEFAULT '',
    design_brief TEXT DEFAULT '',
    learning_objectives JSONB NOT NULL DEFAULT '[]'::jsonb,
    success_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'draft',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS eportfolios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES design_projects(id) ON DELETE CASCADE,
    student_id UUID REFERENCES users(id) ON DELETE SET NULL,
    client_audience TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'in_progress',
    teacher_approved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS portfolio_sections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    eportfolio_id UUID NOT NULL REFERENCES eportfolios(id) ON DELETE CASCADE,
    criterion CHAR(1) NOT NULL CHECK (criterion IN ('A', 'B', 'C', 'D')),
    strand TEXT NOT NULL,
    content_type TEXT NOT NULL DEFAULT 'student_evidence'
        CHECK (content_type IN ('template_prompt', 'student_evidence', 'teacher_note')),
    body TEXT NOT NULL DEFAULT '',
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (eportfolio_id, strand, content_type)
);

-- 5. Assessment Criteria & School-Approved Descriptors
CREATE TABLE IF NOT EXISTS assessment_descriptors (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
    criterion CHAR(1) NOT NULL CHECK (criterion IN ('A', 'B', 'C', 'D')),
    strand TEXT NOT NULL,
    band TEXT NOT NULL CHECK (band IN ('0', '1-2', '3-4', '5-6', '7-8')),
    command_term TEXT NOT NULL,
    descriptor_text TEXT NOT NULL,
    is_official BOOLEAN NOT NULL DEFAULT FALSE,
    approved_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Educational Knowledge Base & pgvector Chunks (RAG)
CREATE TABLE IF NOT EXISTS kb_documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    source_path TEXT DEFAULT '',
    category TEXT NOT NULL,
    myp_year TEXT NOT NULL DEFAULT 'all',
    criterion TEXT NOT NULL DEFAULT 'all',
    mime_type TEXT NOT NULL DEFAULT 'text/plain',
    sha256 TEXT NOT NULL,
    chunk_count INT NOT NULL DEFAULT 0,
    uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Adjust vector dimension to match your local embedding model (768 for nomic-embed-text)
CREATE TABLE IF NOT EXISTS kb_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES kb_documents(id) ON DELETE CASCADE,
    chunk_index INT NOT NULL,
    content TEXT NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    embedding vector(768),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_kb_chunks_embedding
    ON kb_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- 7. Student Submissions, AI Assessments & Teacher Feedback
CREATE TABLE IF NOT EXISTS student_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    eportfolio_id UUID REFERENCES eportfolios(id) ON DELETE CASCADE,
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
    criterion CHAR(1) NOT NULL CHECK (criterion IN ('A', 'B', 'C', 'D')),
    strand TEXT DEFAULT '',
    extracted_text TEXT NOT NULL,
    source_filename TEXT DEFAULT '',
    visual_notes TEXT DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_assessments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    submission_id UUID NOT NULL REFERENCES student_submissions(id) ON DELETE CASCADE,
    model_name TEXT NOT NULL,
    engine_mode TEXT NOT NULL,
    suggested_level TEXT NOT NULL,
    evidence_found JSONB NOT NULL DEFAULT '[]'::jsonb,
    strengths JSONB NOT NULL DEFAULT '[]'::jsonb,
    missing_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
    weaknesses JSONB NOT NULL DEFAULT '[]'::jsonb,
    justification TEXT NOT NULL,
    improvements JSONB NOT NULL DEFAULT '[]'::jsonb,
    confidence_note TEXT DEFAULT '',
    rag_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
    teacher_override_level TEXT,
    teacher_approved BOOLEAN NOT NULL DEFAULT FALSE,
    reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS teacher_feedback (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assessment_id UUID NOT NULL REFERENCES ai_assessments(id) ON DELETE CASCADE,
    style TEXT NOT NULL CHECK (style IN ('short', 'detailed', 'moderation')),
    comment_text TEXT NOT NULL,
    edited_by_teacher BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Curated Training Dataset Examples (Only Teacher-Approved Records!)
CREATE TABLE IF NOT EXISTS dataset_examples (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE CASCADE,
    split TEXT NOT NULL DEFAULT 'train' CHECK (split IN ('train', 'val', 'test')),
    myp_year SMALLINT NOT NULL CHECK (myp_year BETWEEN 1 AND 5),
    criterion CHAR(1) NOT NULL CHECK (criterion IN ('A', 'B', 'C', 'D')),
    strand TEXT NOT NULL,
    band TEXT NOT NULL CHECK (band IN ('0', '1-2', '3-4', '5-6', '7-8')),
    student_work TEXT NOT NULL,
    evidence TEXT NOT NULL,
    gap TEXT NOT NULL,
    next_step TEXT NOT NULL,
    teacher_comment TEXT NOT NULL,
    approved BOOLEAN NOT NULL DEFAULT TRUE,
    content_hash TEXT UNIQUE NOT NULL,
    version_tag TEXT NOT NULL DEFAULT 'v1',
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Model Versions, Training Sessions & Audit Logs
CREATE TABLE IF NOT EXISTS model_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT UNIQUE NOT NULL,
    base_model TEXT NOT NULL,
    adapter_path TEXT DEFAULT '',
    dataset_version TEXT DEFAULT '',
    eval_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS training_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    model_name TEXT NOT NULL,
    dataset_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned',
    hyperparams JSONB NOT NULL DEFAULT '{}'::jsonb,
    metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id UUID REFERENCES schools(id) ON DELETE SET NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
