import { defineChannel, POST } from "eve/channels";

export default defineChannel({
  turnPolicy: "queue",
  routes: [
    POST("/eve/v1/whatsapp-simulator/:retailerId/inbound", async (request, { from, params }) => {
      const body = (await request.json()) as { message?: string; senderName?: string };
      const message = body.message ?? "";
      const delivery = await from(`whatsapp-sim-${params.retailerId}`).send(
        `[Simulated WhatsApp Reply from ${body.senderName ?? params.retailerId}]: ${message}`,
        { auth: null }
      );
      return Response.json(delivery, { status: 202 });
    }),
  ],
});
