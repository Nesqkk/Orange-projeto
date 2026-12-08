import { ImageResponse } from "next/og";

// Cartão de 1200×630 usado quando o site é compartilhado em redes sociais e
// aplicativos de mensagem. É gerado no build (o site é export estático), e o Next
// injeta as tags og:image e twitter:image em todas as páginas.
export const alt = "Orange — O lado mais vivo da sua rotina";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";
// Obrigatório com output: "export" — sem isto o build para em
// "export const dynamic = force-static not configured on route /opengraph-image".
// Diz ao Next que a imagem é gerada uma vez no build, não a cada pedido.
export const dynamic = "force-static";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "linear-gradient(135deg, #070707 0%, #140c04 58%, #2a1403 100%)",
          color: "#f5f3ed",
          position: "relative",
        }}
      >
        <div
          style={{
            position: "absolute",
            top: -180,
            right: -140,
            width: 620,
            height: 620,
            borderRadius: 620,
            background: "radial-gradient(circle, rgba(255,107,24,0.6) 0%, rgba(255,107,24,0) 68%)",
          }}
        />

        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 56,
              background: "#ff6b18",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 32,
              fontWeight: 700,
              color: "#101010",
            }}
          >
            O
          </div>
          <div style={{ fontSize: 26, letterSpacing: 10, color: "#ff9a56" }}>ORANGE</div>
        </div>

        {/* O renderizador do next/og (satori) exige display explícito em cada
            div com mais de um filho, por isso cada linha é um bloco próprio. */}
        <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
          <div style={{ display: "flex", fontSize: 80, lineHeight: 1.04, letterSpacing: -3, fontWeight: 700 }}>
            O lado mais vivo
          </div>
          <div style={{ display: "flex", gap: 20, fontSize: 80, lineHeight: 1.04, letterSpacing: -3, fontWeight: 700, marginTop: -26 }}>
            <span>da sua</span>
            <span style={{ color: "#ff8a3d" }}>rotina.</span>
          </div>
          <div style={{ display: "flex", fontSize: 30, color: "#b6b2a8" }}>
            Suco de laranja gelado, em garrafa que volta pra você.
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 24, color: "#8f8c85" }}>
          <div>app.bebaorange.com</div>
          <div style={{ color: "#ff8a3d" }}>Brasília</div>
        </div>
      </div>
    ),
    size,
  );
}
