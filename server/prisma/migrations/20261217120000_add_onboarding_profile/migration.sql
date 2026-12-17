-- Onboarding profile: learning details only (subjects, goal, study time,
-- preferred methods, optional exam date) plus when the mandatory setup was
-- completed. No contact or identity fields are added.
ALTER TABLE "User"
  ADD COLUMN "subjects" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "studyGoal" TEXT,
  ADD COLUMN "dailyStudyMinutes" INTEGER,
  ADD COLUMN "preferredStudyMethods" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "targetExamDate" TEXT,
  ADD COLUMN "onboardingCompletedAt" TIMESTAMP(3);
