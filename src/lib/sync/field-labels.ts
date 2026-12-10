// The game fields a source can change, as the admin screens name them. Pure.
import type { GameField } from "@/lib/sync/types";

export const GAME_FIELD_LABELS: Readonly<Record<GameField, string>> = {
  date: "datums", startTime: "laiks", venueId: "vieta", score: "rezultāts", penalties: "pendeles", extraTime: "papildlaiks",
  status: "statuss", round: "kārta", attendance: "skatītāji",
};
