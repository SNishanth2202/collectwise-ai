import { env } from "../env.js";
import type { ClientSession } from "eve/client";

type EveDelivery = Awaited<ReturnType<ClientSession["send"]>>;

export interface EveTurnResult {
  sessionId: string;
  streamIndex: number;
  status: "completed" | "waiting" | "failed";
  reply: string;
  inputRequests: Array<{
    interactionId: string;
    prompt: string;
    title?: string;
    options: Array<{ id: string; label: string }>;
    allowFreeform: boolean;
  }>;
  events: unknown[];
}

export type EveInputResponse = {
  interactionId: string;
  optionId: string;
};

export async function runEveTurn(params: {
  query: string;
  sessionId?: string;
  streamIndex?: number;
  inputResponses?: EveInputResponse[];
}): Promise<EveTurnResult> {
  const { Client, parseAnswers } = await import("eve/client");
  const auth = env.EVE_BEARER_TOKEN
    ? { bearer: env.EVE_BEARER_TOKEN }
    : process.env.VERCEL_OIDC_TOKEN
    ? { vercelOidc: { token: process.env.VERCEL_OIDC_TOKEN } }
    : undefined;
  const client = new Client({
    baseUrl: env.EVE_BASE_URL.replace(/\/$/, ""),
    ...(auth ? { auth } : {}),
  });

  let session: ClientSession;
  let delivery: EveDelivery;

  if (params.sessionId) {
    session = client.sessions.attach(params.sessionId, {
      streamIndex: params.streamIndex ?? 0,
    });
    if (params.inputResponses?.length) {
      delivery = await session.respond(parseAnswers(params.inputResponses));
    } else {
      delivery = await session.send(params.query);
    }
  } else {
    if (!params.query) throw new Error("A message is required to start an Eve session.");
    const created = await client.sessions.create({ message: params.query });
    session = created.session;
    delivery = created.delivery;
  }

  const [result, events] = await Promise.all([
    delivery.result(),
    (async () => {
      const collected: unknown[] = [];
      for await (const event of delivery.stream()) collected.push(event);
      return collected;
    })(),
  ]);
  const snapshot = await session.snapshot();
  const status: "completed" | "waiting" | "failed" = result.status === "awaiting-input"
    ? "waiting"
    : result.status === "completed"
    ? "completed"
    : "failed";

  return {
    sessionId: snapshot.session.sessionId || params.sessionId || result.sessionId,
    streamIndex: snapshot.session.streamIndex,
    status,
    reply: result.reply ?? "",
    inputRequests: result.interactions
      .filter((interaction) => interaction.status === "open")
      .map((interaction) => ({
        interactionId: interaction.interactionId,
        prompt: interaction.request.prompt,
        title: interaction.request.title,
        options: (interaction.request.options ?? []).map((option) => ({ id: option.id, label: option.label })),
        allowFreeform: interaction.request.allowFreeform ?? false,
      })),
    events,
  };
}
