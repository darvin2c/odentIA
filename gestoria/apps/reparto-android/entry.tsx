import {useState} from "react"
import {Linking, Switch, Text, View} from "react-native"
import {account,clearIdentity} from "./client"
import {Action,Field,styles} from "./controls"

type Mode = "login" | "register" | "recover" | "factor"
export function Entry({onEnter}:{onEnter:()=>Promise<void>}) {
  const [mode,setMode]=useState<Mode>("login")
  const [email,setEmail]=useState("")
  const [password,setPassword]=useState("")
  const [name,setName]=useState("")
  const [code,setCode]=useState("")
  const [backup,setBackup]=useState(false)
  const [accepted,setAccepted]=useState(false)
  const [notice,setNotice]=useState("")
  function switchMode(value:Mode) {setMode(value);setPassword("");setNotice("");setCode("")}
  const title={login:"Entra a repartir",register:"Regístrate como repartidor",recover:"Recupera tu contraseña",factor:"Confirma tu identidad"}[mode]
  async function submit() {
    if (mode==="factor") {
      await account(backup?"/two-factor/verify-backup-code":"/two-factor/verify-totp",{code:code.trim()})
      clearIdentity()
      await onEnter()
      return
    }
    const address=email.trim()
    if (!address.includes("@")) throw new Error("Escribe tu correo.")
    if(mode==="recover"){
      await account("/access-link/request",{email:address,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone})
      switchMode("login");setNotice("Revisa tu correo para recuperar el acceso. Después vuelve a entrar aquí.")
      return
    }
    if(mode==="register"){
      if(!name.trim() || !accepted) throw new Error("Completa tu nombre y acepta las condiciones.")
      const [firstName,...last]=name.trim().split(/\s+/)
      await account("/sign-up/email",{email:address,password,name:name.trim(),firstName,lastName:last.join(" "),termsVersion:"2026-10-26"})
      switchMode("login");setNotice("Confirma tu correo con el mensaje que te enviamos. Luego entra aquí.")
      return
    }
    const result=await account<{twoFactorRedirect?:boolean}>("/sign-in/email",{email:address,password,rememberMe:true})
    setPassword("")
    if(result.twoFactorRedirect){switchMode("factor");return}
    clearIdentity()
    await onEnter()
  }
  return <View style={styles.card}><Text accessibilityRole="header" style={styles.title}>{title}</Text>
    {notice?<Text accessibilityLiveRegion="polite" style={styles.body}>{notice}</Text>:null}
    {mode==="register" && <Field label="Tu nombre" value={name} onChangeText={setName} autoComplete="name"/>}
    {mode!=="factor" && <Field label="Correo" value={email} onChangeText={setEmail} autoComplete="email" keyboardType="email-address" autoCapitalize="none"/>}
    {(mode==="login" || mode==="register") && <Field label="Contraseña" value={password} onChangeText={setPassword} secureTextEntry autoComplete={mode==="register"?"new-password":"current-password"}/>}
    {mode==="register" && <><Text onPress={()=>void Linking.openURL("https://gestoria24.com/terminos")} accessibilityRole="link">Leer términos de uso</Text><Text onPress={()=>void Linking.openURL("https://gestoria24.com/privacidad")} accessibilityRole="link">Leer política de privacidad</Text><Text>Acepto las condiciones</Text><Switch accessibilityLabel="Acepto las condiciones" value={accepted} onValueChange={setAccepted}/></>}
    {mode==="factor" && <><Field label={backup?"Código de respaldo":"Código de la aplicación"} value={code} onChangeText={setCode}/><Action label={backup?"Usar mi aplicación":"Usar código de respaldo"} onPress={()=>setBackup(!backup)} secondary/></>}
    <Action key={mode} label={{login:"Entrar",register:"Crear mi cuenta",recover:"Enviar correo",factor:"Confirmar código"}[mode]} onPress={submit}/>
    {mode==="login"?<><Action label="Registrarme como repartidor" onPress={()=>switchMode("register")} secondary/><Action label="¿Olvidaste tu contraseña?" onPress={()=>switchMode("recover")} secondary/></>:<Action label="Volver a entrar" onPress={()=>switchMode("login")} secondary/>}
  </View>
}
