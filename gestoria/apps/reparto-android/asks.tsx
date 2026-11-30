import { useEffect, useState } from "react"
import { BackHandler, ScrollView, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { type Ask, answer, currentAsk, onAsk } from "./ask"
import { Action, Bar, Note, Sheet, T } from "./controls"
import { SofiAttentive } from "./orders"
import { Title } from "./profile"
import { useTheme } from "./theme"

/**
 * Las explicaciones de los permisos, cuando se entienden (tablero 05): la de la ubicación es una
 * pantalla entera con Sofi antes de que Android pregunte; las demás, una hoja con dos caminos. Nada
 * frena el trabajo: «Ahora no» siempre sigue.
 */
export function Asks() {
  const [shown, setShown] = useState<Ask | null>(currentAsk)
  useEffect(() => {
    const stop = onAsk(() => setShown(currentAsk()))
    setShown(currentAsk())
    return stop
  }, [])
  if (!shown) return null
  if (shown.kind === "location") return <LocationScreen names={shown.names} />
  const sheet = {
    background: {
      title: "Para seguir con el celular en el bolsillo",
      text: "En Ajustes puedes permitir la ubicación todo el tiempo durante tu reparto.",
      yes: "Ir a Ajustes",
      no: "Ahora no",
    },
    battery: {
      title: "Batería durante el reparto",
      text: "Para que Android siga compartiendo con la pantalla apagada, puedes ajustar el ahorro de batería de Reparto.",
      yes: "Abrir ajustes",
      no: "Ahora no",
    },
    settings: {
      title: "Ubicación apagada",
      text: "Puedes activarla en los ajustes de Reparto. Tus entregas siguen disponibles.",
      yes: "Abrir ajustes",
      no: "Ahora no",
    },
    interrupted: {
      title: `Ubicación en tu ${shown.kind === "interrupted" ? shown.brand : "celular"}`,
      text: "Si se cortó con la pantalla apagada, abre los ajustes de Reparto y revisa Batería. Según el modelo puede aparecer «Sin restricciones» o «Inicio automático».",
      yes: "Abrir ajustes",
      no: "Cerrar",
    },
  }[shown.kind]
  return (
    <Sheet visible title={sheet.title} text={sheet.text} onClose={() => answer(false)}>
      <Action label={sheet.yes} onPress={() => answer(true)} />
      <Action label={sheet.no} kind="link" onPress={() => answer(false)} />
    </Sheet>
  )
}

/**
 * «Tu ubicación, solo durante el reparto»: antes de que Android pregunte, quién la ve y cuándo. Va
 * encima de la pantalla de trabajo y no en un `Modal`: dentro de un `Modal` Android no cambia el
 * color de los íconos de arriba y quedaban blancos sobre el fondo claro. «Atrás» es «Ahora no».
 */
function LocationScreen({ names }: { names: string }) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      answer(false)
      return true
    })
    return () => sub.remove()
  }, [])
  return (
    <ScrollView
      accessibilityViewIsModal
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 100,
        elevation: 100,
        backgroundColor: theme.bg,
      }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: insets.top + 18,
        paddingBottom: insets.bottom + 14,
        paddingHorizontal: 22,
        gap: 14,
      }}
    >
      <Bar />
      <SofiAttentive size={68} />
      <Title before="Tu ubicación, solo " word="durante el reparto" />
      <T size={16} color={theme.muted}>
        Mientras llevas sus pedidos, {names || "la tienda"} puede ver tu ubicación. Así no te llama
        para preguntar por dónde vas.
      </T>
      <Note icon="ok">Solo desde «Salí» hasta tu última entrega.</Note>
      <Note icon="ok">Siempre ves arriba que estás compartiendo, y con qué tienda.</Note>
      <Note icon="ok">Puedes pausarla cuando quieras.</Note>
      <View style={{ flex: 1, minHeight: 8 }} />
      <View style={{ gap: 8 }}>
        <Action label="Continuar" onPress={() => answer(true)} />
        <Action label="Ahora no" kind="link" onPress={() => answer(false)} />
        <T size={15} color={theme.muted} style={{ textAlign: "center" }}>
          Con «Ahora no» sales igual: tus entregas siguen disponibles.
        </T>
      </View>
    </ScrollView>
  )
}
