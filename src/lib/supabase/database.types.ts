// Espelha supabase/migrations/*.sql. Regerar com:
//   npx supabase gen types typescript --project-id <id> > src/lib/supabase/database.types.ts
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type SkillLevel = "iniciante" | "intermediario" | "avancado";
type ProjectStatus = "generating" | "proposed" | "active" | "completed" | "abandoned" | "rejected" | "failed";
type MilestoneStatus = "locked" | "open" | "validating" | "passed";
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
        };
        Insert: {
          id?: string;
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
    };
    Enums: {
      skill_level: SkillLevel;
      project_status: ProjectStatus;
      milestone_status: MilestoneStatus;
      evidence_kind: EvidenceKind;
    };
    CompositeTypes: { [_ in never]: never };
  };
};

export type Tables<T extends keyof Database["public"]["Tables"]> = Database["public"]["Tables"][T]["Row"];
export type Enums<T extends keyof Database["public"]["Enums"]> = Database["public"]["Enums"][T];
