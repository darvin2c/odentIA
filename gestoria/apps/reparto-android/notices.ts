import * as Notifications from "expo-notifications"
import * as SecureStore from "expo-secure-store"
import * as TaskManager from "expo-task-manager"

const TASK = "courier-delivery-notice"
const DEVICE = "courier.notice-device"

/** FCM manda datos. Solo la instalación vinculada puede mostrarlos, incluso con la app cerrada. */
TaskManager.defineTask<Notifications.NotificationTaskPayload>(TASK, async ({ data }) => {
  if (!data || !("data" in data)) return
  const payload = data.data
  if (
    typeof payload.device !== "string" ||
    typeof payload.noticeTitle !== "string" ||
    typeof payload.noticeBody !== "string"
  )
    return
  if ((await SecureStore.getItemAsync(DEVICE)) !== payload.device) return
  await Notifications.scheduleNotificationAsync({
    content: { title: payload.noticeTitle, body: payload.noticeBody },
    trigger: { channelId: "deliveries" },
  })
})

Notifications.setNotificationHandler({
  handleNotification: async ({ request }) => {
    const remote = request.trigger && "type" in request.trigger && request.trigger.type === "push"
    return {
      shouldShowBanner: !remote,
      shouldShowList: !remote,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }
  },
})

export async function bindNotices(device: string) {
  await SecureStore.setItemAsync(DEVICE, device)
  await Notifications.registerTaskAsync(TASK)
}

export async function disableNotices() {
  await SecureStore.deleteItemAsync(DEVICE)
  await Notifications.dismissAllNotificationsAsync()
}
