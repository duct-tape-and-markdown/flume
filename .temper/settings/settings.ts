import { settings } from "@dtmd/temper/claude-code";

export const settings_settings = settings({
  name: "settings",
  satisfies: ["artifact-homes"],
  autoMemoryEnabled: false,
});
