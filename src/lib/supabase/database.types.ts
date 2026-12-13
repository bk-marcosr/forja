// Espelha supabase/migrations/*.sql. Regerar com:
//   npx supabase gen types typescript --project-id <id> > src/lib/supabase/database.types.ts
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type SkillLevel = "iniciante" | "intermediario" | "avancado";
type ProjectStatus = "generating" | "proposed" | "active" | "completed" | "abandoned" | "rejected" | "failed";
type MilestoneStatus = "locked" | "open" | "validating" | "passed";
type JobStatus = "queued" | "running" | "done" | "failed";
type EvidenceKind = "manual" | "repository" | "ci" | "deploy" | "acceptance_test" | "llm_review";

export type Database = {
  __InternalSupabase: { PostgrestVersion: "13" };
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          github_login: string | null;
          display_name: string | null;
          level: SkillLevel | null;
          known_stacks: string[];
          learning_goals: string[];
          hours_per_week: number | null;
          onboarded_at: string | null;
          portfolio_public: boolean;
          portfolio_bio: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          github_login?: string | null;
          display_name?: string | null;
          level?: SkillLevel | null;
          known_stacks?: string[];
          learning_goals?: string[];
          hours_per_week?: number | null;
          onboarded_at?: string | null;
          portfolio_public?: boolean;
          portfolio_bio?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["profiles"]["Insert"]>;
        Relationships: [];
      };
      projects: {
        Row: {
          id: string;
          user_id: string;
          status: ProjectStatus;
          title: string | null;
          summary: string | null;
          difficulty: number | null;
          reroll_index: number;
          generation_error: string | null;
          generation_started_at: string;
          accepted_at: string | null;
          completed_at: string | null;
          abandoned_at: string | null;
          abandon_reason: string | null;
          deploy_url: string | null;
          deploy_checked_at: string | null;
          deploy_healthy: boolean | null;
          deploy_last_result: Json | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          status?: ProjectStatus;
          title?: string | null;
          summary?: string | null;
          difficulty?: number | null;
          reroll_index?: number;
          generation_error?: string | null;
          generation_started_at?: string;
          accepted_at?: string | null;
          completed_at?: string | null;
          abandoned_at?: string | null;
          abandon_reason?: string | null;
          deploy_url?: string | null;
          deploy_checked_at?: string | null;
          deploy_healthy?: boolean | null;
          deploy_last_result?: Json | null;
        };
        Update: Partial<Database["public"]["Tables"]["projects"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "projects_user_id_fkey";
            columns: ["user_id"];
            isOneToOne: false;
            referencedRelation: "profiles";
            referencedColumns: ["id"];
          },
        ];
      };
      project_specs: {
        Row: {
          id: string;
          project_id: string;
          version: number;
          schema_version: number;
          model: string;
          spec: Json;
          input_tokens: number | null;
          output_tokens: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          version?: number;
          schema_version?: number;
          model: string;
          spec: Json;
          input_tokens?: number | null;
          output_tokens?: number | null;
        };
        Update: Partial<Database["public"]["Tables"]["project_specs"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "project_specs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      milestones: {
        Row: {
          id: string;
          project_id: string;
          position: number;
          title: string;
          goal: string;
          status: MilestoneStatus;
          passed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          position: number;
          title: string;
          goal: string;
          status?: MilestoneStatus;
          passed_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["milestones"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "milestones_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      tasks: {
        Row: {
          id: string;
          milestone_id: string;
          position: number;
          title: string;
          description: string;
          estimate_hours: number | null;
          done_at: string | null;
        };
        Insert: {
          id?: string;
          milestone_id: string;
          position: number;
          title: string;
          description: string;
          estimate_hours?: number | null;
          done_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["tasks"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "tasks_milestone_id_fkey";
            columns: ["milestone_id"];
            isOneToOne: false;
            referencedRelation: "milestones";
            referencedColumns: ["id"];
          },
        ];
      };
      acceptance_criteria: {
        Row: {
          id: string;
          milestone_id: string;
          position: number;
          description: string;
          gherkin: string | null;
          evidence_kind: EvidenceKind;
          required: boolean;
          code: string;
        };
        Insert: {
          id?: string;
          code?: string;
          milestone_id: string;
          position: number;
          description: string;
          gherkin?: string | null;
          evidence_kind: EvidenceKind;
          required?: boolean;
        };
        Update: Partial<Database["public"]["Tables"]["acceptance_criteria"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "acceptance_criteria_milestone_id_fkey";
            columns: ["milestone_id"];
            isOneToOne: false;
            referencedRelation: "milestones";
            referencedColumns: ["id"];
          },
        ];
      };
      evidence: {
        Row: {
          id: string;
          criterion_id: string;
          kind: EvidenceKind;
          passed: boolean;
          payload: Json;
          source: string;
          created_at: string;
          seq: number;
        };
        Insert: {
          id?: string;
          criterion_id: string;
          kind: EvidenceKind;
          passed: boolean;
          payload?: Json;
          source: string;
        };
        Update: Partial<Database["public"]["Tables"]["evidence"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "evidence_criterion_id_fkey";
            columns: ["criterion_id"];
            isOneToOne: false;
            referencedRelation: "acceptance_criteria";
            referencedColumns: ["id"];
          },
        ];
      };
      github_installations: {
        Row: { installation_id: number; user_id: string; account_login: string; created_at: string };
        Insert: { installation_id: number; user_id: string; account_login: string };
        Update: Partial<Database["public"]["Tables"]["github_installations"]["Insert"]>;
        Relationships: [];
      };
      repo_links: {
        Row: {
          project_id: string;
          installation_id: number;
          repo_id: number;
          repo_full_name: string;
          default_branch: string;
          linked_at: string;
        };
        Insert: {
          project_id: string;
          installation_id: number;
          repo_id: number;
          repo_full_name: string;
          default_branch: string;
        };
        Update: Partial<Database["public"]["Tables"]["repo_links"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "repo_links_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: true;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_deliveries: {
        Row: { delivery_id: string; event: string; received_at: string };
        Insert: { delivery_id: string; event: string };
        Update: Partial<Database["public"]["Tables"]["webhook_deliveries"]["Insert"]>;
        Relationships: [];
      };
      jobs: {
        Row: {
          id: number;
          kind: string;
          payload: Json;
          status: JobStatus;
          attempts: number;
          max_attempts: number;
          run_after: string;
          locked_at: string | null;
          last_error: string | null;
          created_at: string;
          finished_at: string | null;
          dedupe_key: string | null;
          state: Json | null;
          yields: number;
        };
        Insert: { kind: string; payload?: Json; max_attempts?: number; run_after?: string; dedupe_key?: string | null };
        Update: Partial<Database["public"]["Tables"]["jobs"]["Insert"]>;
        Relationships: [];
      };
      reviews: {
        Row: {
          id: string;
          project_id: string;
          milestone_id: string;
          head_sha: string;
          model: string;
          result: Json;
          created_at: string;
        };
        Insert: { id?: string; project_id: string; milestone_id: string; head_sha: string; model: string; result: Json };
        Update: Partial<Database["public"]["Tables"]["reviews"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "reviews_milestone_id_fkey";
            columns: ["milestone_id"];
            isOneToOne: false;
            referencedRelation: "milestones";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "reviews_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      checkins: {
        Row: {
          id: string;
          project_id: string;
          day: string;
          user_note: string | null;
          result: Json | null;
          model: string | null;
          generation_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          project_id: string;
          day: string;
          user_note?: string | null;
          result?: Json | null;
          model?: string | null;
          generation_count?: number;
        };
        Update: Partial<Database["public"]["Tables"]["checkins"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "checkins_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      acceptance_plans: {
        Row: {
          criterion_id: string;
          project_id: string;
          plan: Json;
          model: string;
          dev_hint: string | null;
          stale: boolean;
          generation_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          criterion_id: string;
          project_id: string;
          plan: Json;
          model: string;
          dev_hint?: string | null;
          stale?: boolean;
          generation_count?: number;
        };
        Update: Partial<Database["public"]["Tables"]["acceptance_plans"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "acceptance_plans_criterion_id_fkey";
            columns: ["criterion_id"];
            isOneToOne: true;
            referencedRelation: "acceptance_criteria";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "acceptance_plans_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      project_test_credentials: {
        Row: { project_id: string; header_name: string; header_value: string; updated_at: string };
        Insert: { project_id: string; header_name: string; header_value: string };
        Update: Partial<Database["public"]["Tables"]["project_test_credentials"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "project_test_credentials_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: true;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      persist_generated_spec: {
        Args: {
          p_project_id: string;
          p_model: string;
          p_spec: Json;
          p_input_tokens: number;
          p_output_tokens: number;
        };
        Returns: undefined;
      };
      claim_jobs: {
        Args: { p_limit: number; p_lock_timeout?: string };
        Returns: Database["public"]["Tables"]["jobs"]["Row"][];
      };
      complete_job: { Args: { p_job_id: number }; Returns: undefined };
      fail_job: { Args: { p_job_id: number; p_error: string; p_retryable: boolean }; Returns: boolean };
      reschedule_job: {
        Args: { p_job_id: number; p_delay_seconds: number; p_state: Json | null; p_max_yields?: number };
        Returns: boolean;
      };
      evaluate_milestone_gate: { Args: { p_milestone_id: string }; Returns: string };
      public_portfolio: { Args: { p_login: string }; Returns: Json };
      enqueue_periodic_jobs: {
        Args: { p_deploy_interval?: string; p_timezone?: string; p_checkin_hour?: number };
        Returns: number;
      };
    };
    Enums: {
      skill_level: SkillLevel;
      project_status: ProjectStatus;
      milestone_status: MilestoneStatus;
      evidence_kind: EvidenceKind;
      job_status: JobStatus;
    };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
export type Enums<T extends keyof Database["public"]["Enums"]> = Database["public"]["Enums"][T];
