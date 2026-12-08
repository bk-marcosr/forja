import { Suspense } from "react";
import { requireUserId } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { Card, Skeleton } from "@/components/ui";
import { OnboardingForm } from "./onboarding-form";

export const metadata = { title: "Perfil" };

async function OnboardingContent() {
  const userId = await requireUserId();
  const supabase = await createClient();
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("level, known_stacks, learning_goals, hours_per_week")
    .eq("id", userId)
    .single();
  if (error) throw new Error(`Falha ao carregar perfil: ${error.message}`);

  return (
    <OnboardingForm
      defaults={{
        level: profile.level ?? "intermediario",
        knownStacks: profile.known_stacks.join(", "),
        learningGoals: profile.learning_goals.join(", "),
        hoursPerWeek: profile.hours_per_week ?? 10,
      }}
    />
  );
}

export default function OnboardingPage() {
  return (
    <div className="mx-auto max-w-xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Seu perfil</h1>
        <p className="text-sm text-muted">Calibra dificuldade, escopo e stack dos projetos gerados.</p>
      </div>
      <Card>
        <Suspense fallback={<Skeleton lines={6} />}>
          <OnboardingContent />
        </Suspense>
      </Card>
    </div>
  );
}
