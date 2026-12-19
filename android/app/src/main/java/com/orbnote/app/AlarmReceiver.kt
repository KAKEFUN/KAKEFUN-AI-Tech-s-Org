package com.orbnote.app

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.os.Build
import androidx.core.app.NotificationCompat

class AlarmReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra(EXTRA_ALARM_ID) ?: "alarm"
        val title = intent.getStringExtra(EXTRA_TITLE) ?: "智能语音闹钟"
        val targetTime = intent.getStringExtra(EXTRA_TARGET_TIME) ?: ""
        val leadMinutes = intent.getIntExtra(EXTRA_LEAD_MINUTES, 0)

        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val alarmSound = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
            ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "灵动纪精确闹钟提醒",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "灵动球自动规划的闹钟与提前量提醒"
                enableVibration(true)
                vibrationPattern = longArrayOf(0, 350, 200, 350, 200, 500)
                setSound(
                    alarmSound,
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
            }
            manager.createNotificationChannel(channel)
        }

        val openAppIntent = PendingIntent.getActivity(
            context,
            id.hashCode(),
            Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val detail = if (leadMinutes > 0 && targetTime.isNotEmpty()) {
            "原定 $targetTime · 已提前 $leadMinutes 分钟提醒"
        } else if (targetTime.isNotEmpty()) {
            "准点提醒 · $targetTime"
        } else {
            "点击查看日程与便签"
        }

        val notification = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_orb_floating)
            .setContentTitle("闹钟：$title")
            .setContentText(detail)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_ALARM)
            .setAutoCancel(true)
            .setSound(alarmSound)
            .setVibrate(longArrayOf(0, 350, 200, 350, 200, 500))
            .setContentIntent(openAppIntent)
            .build()

        manager.notify(id.hashCode(), notification)
    }

    companion object {
        const val CHANNEL_ID = "orbnote_exact_alarms"
        const val EXTRA_ALARM_ID = "extra_alarm_id"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_TARGET_TIME = "extra_target_time"
        const val EXTRA_LEAD_MINUTES = "extra_lead_minutes"
    }
}
