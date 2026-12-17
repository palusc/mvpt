-- Fortschritt bleibt erhalten, wenn ein Titel aus "Weiterschauen" entfernt wird
ALTER TABLE "Progress" ADD COLUMN "hiddenFromContinue" BOOLEAN NOT NULL DEFAULT false;
