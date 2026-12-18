package com.pookiematch.mobile

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Base64
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import java.io.File
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.sin

class PookieAudioModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private val audioExecutor = Executors.newSingleThreadExecutor()
  private var recorder: MediaRecorder? = null
  private var recordingFile: File? = null
  private var recordingStartedAt: Long = 0L
  private var player: MediaPlayer? = null

  override fun getName(): String = "PookieAudio"

  @ReactMethod
  fun vibrate(ms: Double) {
    val duration = ms.toLong().coerceIn(5L, 250L)
    try {
      val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val mgr =
          reactApplicationContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        mgr?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        reactApplicationContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      } ?: return

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        vibrator.vibrate(
          VibrationEffect.createOneShot(duration, VibrationEffect.DEFAULT_AMPLITUDE)
        )
      } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(duration)
      }
    } catch (_: Exception) {
    }
  }

  @ReactMethod
  fun playNotes(
    freqs: ReadableArray,
    startsSec: ReadableArray,
    durationsSec: ReadableArray,
    waveType: String,
    gain: Double
  ) {
    val count = minOf(freqs.size(), startsSec.size(), durationsSec.size())
    if (count <= 0) return

    val freqList = DoubleArray(count) { freqs.getDouble(it) }
    val startList = DoubleArray(count) { startsSec.getDouble(it) }
    val durList = DoubleArray(count) { durationsSec.getDouble(it) }

    audioExecutor.execute {
      try {
        val sampleRate = 44100
        var totalSec = 0.0
        for (i in 0 until count) {
          totalSec = maxOf(totalSec, startList[i] + durList[i])
        }
        val totalSamples = (totalSec * sampleRate).toInt().coerceIn(1, sampleRate * 3)
        val mix = DoubleArray(totalSamples)

        for (i in 0 until count) {
          val f = freqList[i]
          val sIdx = (startList[i] * sampleRate).toInt().coerceAtLeast(0)
          val nLen = (durList[i] * sampleRate).toInt().coerceAtLeast(1)
          val endIdx = minOf(totalSamples, sIdx + nLen)
          for (n in sIdx until endIdx) {
            val localT = (n - sIdx).toDouble() / sampleRate
            val env = exp(-5.2 * (localT / durList[i].coerceAtLeast(0.02)))
            val phase = (f * localT) % 1.0
            val sample = if (waveType == "triangle") {
              4.0 * abs(phase - 0.5) - 1.0
            } else {
              sin(2.0 * PI * phase)
            }
            mix[n] += sample * gain * env
          }
        }

        val pcm = ShortArray(totalSamples)
        for (i in 0 until totalSamples) {
          val clamped = (mix[i] * 32767.0).coerceIn(-32767.0, 32767.0)
          pcm[i] = clamped.toInt().toShort()
        }

        val attrs = AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_MEDIA)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
        val format = AudioFormat.Builder()
          .setSampleRate(sampleRate)
          .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
          .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
          .build()
        val bufferBytes = maxOf(
          AudioTrack.getMinBufferSize(
            sampleRate,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT
          ),
          pcm.size * 2
        )

        val track = AudioTrack.Builder()
          .setAudioAttributes(attrs)
          .setAudioFormat(format)
          .setBufferSizeInBytes(bufferBytes)
          .setTransferMode(AudioTrack.MODE_STATIC)
          .build()

        track.write(pcm, 0, pcm.size)
        track.play()
        Thread.sleep(((totalSec * 1000.0).toLong() + 40L).coerceAtMost(3200L))
        track.stop()
        track.release()
      } catch (_: Exception) {
      }
    }
  }

  @ReactMethod
  fun startVoiceRecording(promise: Promise) {
    try {
      cleanupRecorder()
      val file = File(reactApplicationContext.cacheDir, "pm_voice_${System.currentTimeMillis()}.m4a")
      val rec = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        MediaRecorder(reactApplicationContext)
      } else {
        @Suppress("DEPRECATION")
        MediaRecorder()
      }
      rec.setAudioSource(MediaRecorder.AudioSource.MIC)
      rec.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
      rec.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
      rec.setAudioEncodingBitRate(64000)
      rec.setAudioSamplingRate(22050)
      rec.setOutputFile(file.absolutePath)
      rec.prepare()
      rec.start()
      recorder = rec
      recordingFile = file
      recordingStartedAt = System.currentTimeMillis()
      promise.resolve(file.absolutePath)
    } catch (e: Exception) {
      cleanupRecorder()
      promise.reject("RECORD_START_ERROR", e.message ?: "Could not start recording", e)
    }
  }

  @ReactMethod
  fun stopVoiceRecording(promise: Promise) {
    val rec = recorder
    val file = recordingFile
    if (rec == null || file == null) {
      promise.reject("RECORD_NOT_ACTIVE", "No active voice recording")
      return
    }
    try {
      rec.stop()
      rec.release()
      recorder = null
      val elapsedSec = maxOf(1, ((System.currentTimeMillis() - recordingStartedAt) / 1000L).toInt())
      val bytes = file.readBytes()
      file.delete()
      recordingFile = null
      val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
      val map = Arguments.createMap().apply {
        putString("voiceDataUrl", "data:audio/mp4;base64,$b64")
        putInt("durationSec", elapsedSec)
      }
      promise.resolve(map)
    } catch (e: Exception) {
      cleanupRecorder()
      promise.reject("RECORD_STOP_ERROR", e.message ?: "Could not save voice recording", e)
    }
  }

  @ReactMethod
  fun playVoice(dataUrl: String, promise: Promise) {
    try {
      stopPlayerInternal()
      val tempFile = if (dataUrl.startsWith("data:", ignoreCase = true)) {
        val commaIdx = dataUrl.indexOf(',')
        if (commaIdx < 0) throw IllegalArgumentException("Invalid audio data URL")
        val header = dataUrl.substring(0, commaIdx).lowercase()
        val ext = if (header.contains("webm")) "webm" else "m4a"
        val bytes = Base64.decode(dataUrl.substring(commaIdx + 1), Base64.DEFAULT)
        val f = File(reactApplicationContext.cacheDir, "pm_play_${System.currentTimeMillis()}.$ext")
        f.writeBytes(bytes)
        f
      } else {
        null
      }

      val mp = MediaPlayer()
      if (tempFile != null) {
        mp.setDataSource(tempFile.absolutePath)
      } else {
        mp.setDataSource(dataUrl)
      }
      mp.setOnCompletionListener {
        stopPlayerInternal()
        tempFile?.delete()
        promise.resolve(true)
      }
      mp.setOnErrorListener { _, _, _ ->
        stopPlayerInternal()
        tempFile?.delete()
        promise.resolve(false)
        true
      }
      mp.prepare()
      mp.start()
      player = mp
    } catch (e: Exception) {
      stopPlayerInternal()
      promise.reject("PLAY_ERROR", e.message ?: "Could not play voice note", e)
    }
  }

  @ReactMethod
  fun stopVoice() {
    stopPlayerInternal()
  }

  private fun cleanupRecorder() {
    try {
      recorder?.release()
    } catch (_: Exception) {
    }
    recorder = null
    try {
      recordingFile?.delete()
    } catch (_: Exception) {
    }
    recordingFile = null
  }

  private fun stopPlayerInternal() {
    try {
      player?.stop()
    } catch (_: Exception) {
    }
    try {
      player?.release()
    } catch (_: Exception) {
    }
    player = null
  }

  override fun onCatalystInstanceDestroy() {
    cleanupRecorder()
    stopPlayerInternal()
    super.onCatalystInstanceDestroy()
  }
}
