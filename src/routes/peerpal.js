const express = require("express");

function createPeerPalRouter({ env }) {
  const router = express.Router();

  router.post("/message", async (request, response, next) => {
    const message = typeof request.body?.message === "string"
      ? request.body.message.trim()
      : "";

    if (!message) {
      return response.status(400).json({
        error: { code: "invalid_message", message: "Enter a message for PeerPal." }
      });
    }
    if (message.length > 2000) {
      return response.status(413).json({
        error: { code: "message_too_long", message: "Messages must be 2,000 characters or fewer." }
      });
    }
    if (!env.PEERPAL_API_KEY) {
      return response.status(503).json({
        error: {
          code: "peerpal_unavailable",
          message: "PeerPal is not configured yet. Human support and wellbeing tools remain available."
        }
      });
    }

    const systemInstruction =
      "You are PeerPal, a supportive AI companion for the Safe Minds wellbeing platform. " +
      "Be empathetic, respectful, non-judgmental, and concise. Do not claim to be a counsellor, " +
      "therapist, or emergency service. Do not diagnose or prescribe treatment. If the user describes " +
      "immediate danger or self-harm, encourage contacting local emergency services or a trusted qualified person.";

    try {
      const model = encodeURIComponent(env.PEERPAL_MODEL);
      const providerUrl =
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
      const timeout = AbortSignal.timeout(15000);
      const providerResponse = await fetch(providerUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": env.PEERPAL_API_KEY
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: message }] }],
          generationConfig: { temperature: 0.7, maxOutputTokens: 500 }
        }),
        signal: timeout
      });

      const result = await providerResponse.json().catch(() => null);
      if (!providerResponse.ok) {
        console.error(JSON.stringify({
          level: "error",
          event: "peerpal_provider_failed",
          requestId: request.id,
          status: providerResponse.status
        }));
        return response.status(503).json({
          error: {
            code: "peerpal_unavailable",
            message: "PeerPal could not respond right now. Please try again shortly."
          }
        });
      }

      const reply = result?.candidates?.[0]?.content?.parts
        ?.map(part => part.text)
        .filter(Boolean)
        .join("\n")
        ?.trim();

      if (!reply) {
        return response.status(503).json({
          error: {
            code: "peerpal_unavailable",
            message: "PeerPal did not return a response. Please try again."
          }
        });
      }

      response.json({ reply });
    } catch (error) {
      if (error?.name === "TimeoutError") {
        return response.status(503).json({
          error: { code: "peerpal_unavailable", message: "PeerPal took too long to respond. Please try again." }
        });
      }
      next(error);
    }
  });

  return router;
}

module.exports = { createPeerPalRouter };
