const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

admin.initializeApp();
const db = admin.firestore();

// Token de Mercado Pago guardado como secreto (no va en el código de la app)
const MP_TOKEN = defineSecret("MP_ACCESS_TOKEN");

// CAMBIA estos valores por tus URLs reales
const BACK_URLS = {
  success: "https://tu-dominio.com/pago-ok",
  failure: "https://tu-dominio.com/pago-error",
  pending: "https://tu-dominio.com/pago-pendiente",
};
const WEBHOOK_URL = "https://us-central1-TU-PROYECTO.cloudfunctions.net/mpWebhook";

// Llamada desde la app: crea la preferencia de pago y devuelve la URL de checkout
exports.createMpPreference = onCall({ secrets: [MP_TOKEN] }, async (req) => {
  if (!req.auth) throw new HttpsError("unauthenticated", "Inicia sesión.");
  const orderId = req.data && req.data.orderId;
  if (!orderId) throw new HttpsError("invalid-argument", "Falta el pedido.");

  const snap = await db.collection("orders").doc(orderId).get();
  if (!snap.exists || snap.get("customerId") !== req.auth.uid) {
    throw new HttpsError("permission-denied", "Pedido no válido.");
  }
  const o = snap.data();

  const res = await fetch("https://api.mercadopago.com/checkout/preferences", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${MP_TOKEN.value()}`,
    },
    body: JSON.stringify({
      items: [{
        title: `Pedido en ${o.businessName}`,
        quantity: 1,
        unit_price: Number(o.total),
        currency_id: "MXN",
      }],
      external_reference: orderId,
      notification_url: WEBHOOK_URL,
      back_urls: BACK_URLS,
      auto_return: "approved",
    }),
  });
  if (!res.ok) throw new HttpsError("internal", "Mercado Pago rechazó la solicitud.");
  const data = await res.json();
  return { initPoint: data.init_point };
});

// Webhook que Mercado Pago llama cuando cambia un pago
exports.mpWebhook = onRequest({ secrets: [MP_TOKEN] }, async (req, res) => {
  const paymentId = (req.body && req.body.data && req.body.data.id) || req.query["data.id"];
  if (!paymentId) return res.sendStatus(200);

  const r = await fetch(`https://api.mercadopago.com/v1/payments/${paymentId}`, {
    headers: { Authorization: `Bearer ${MP_TOKEN.value()}` },
  });
  const pay = await r.json();
  if (pay.status === "approved" && pay.external_reference) {
    await db.collection("orders").doc(pay.external_reference)
      .update({ paymentStatus: "paid" });
  }
  res.sendStatus(200);
});
