import "server-only";
// The assistant's on/off switch, for the whole instance. The owner's call: an assistant that
// spends AI credits is not something a member should be able to switch on for everybody.
//
// A missing row means ON — the assistant ships enabled, like every other feature — so the switch
// only ever exists once someone has used it. Each person still hides the button for themselves
// (the dock remembers it in the browser); this one removes it for everyone.
import { prisma } from "@/lib/prisma";

export const ASSISTANT_ENABLED_KEY = "assistantEnabled";

export async function isAssistantEnabled(): Promise<boolean> {
  try {
    const row = await prisma.instanceSetting.findUnique({ where: { key: ASSISTANT_ENABLED_KEY } });
    return row?.value !== "0";
  } catch {
    return true;
  }
}

export async function setAssistantEnabled(on: boolean): Promise<void> {
  const value = on ? "1" : "0";
  await prisma.instanceSetting.upsert({
    where: { key: ASSISTANT_ENABLED_KEY },
    create: { key: ASSISTANT_ENABLED_KEY, value },
    update: { value },
  });
}
