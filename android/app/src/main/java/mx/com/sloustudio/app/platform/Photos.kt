package mx.com.sloustudio.app.platform

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.exifinterface.media.ExifInterface
import coil3.ImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import mx.com.sloustudio.app.data.Api
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min

// Photos in and out: Coil loads the community's photos through the app's own
// HTTP client (iOS: AsyncImage), and a picked photo is shrunk to 1600 px and
// turned upright before it goes up, like UIImage.shrunk(to:) in Community.swift.
object Photos {
    @Volatile private var loader: ImageLoader? = null

    /** One loader for the app, with Coil's memory and disk caches (the photos never change). */
    fun loader(context: Context): ImageLoader = loader ?: synchronized(this) {
        loader ?: ImageLoader.Builder(context.applicationContext)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { Api.http })) }
            .crossfade(true)
            .build()
            .also { loader = it }
    }

    /** The photo at `uri`, upright, with its longest side at most `side` pixels. */
    suspend fun shrunk(context: Context, uri: Uri, side: Int = 1600): Bitmap? = withContext(Dispatchers.IO) {
        val resolver = context.contentResolver
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        val boundsStream = resolver.openInputStream(uri) ?: return@withContext null
        // Bounds-only decoding fills the options and returns no bitmap.
        boundsStream.use { BitmapFactory.decodeStream(it, null, bounds) }
        if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return@withContext null
        var sample = 1
        while (max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= side) sample *= 2
        val decoded = resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        } ?: return@withContext null
        val rotation = runCatching {
            resolver.openInputStream(uri)?.use { ExifInterface(it).rotationDegrees } ?: 0
        }.getOrDefault(0)
        val ratio = min(1f, side.toFloat() / max(decoded.width, decoded.height))
        if (ratio == 1f && rotation == 0) return@withContext decoded
        val matrix = Matrix().apply {
            postScale(ratio, ratio)
            if (rotation != 0) postRotate(rotation.toFloat())
        }
        Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true).also { if (it !== decoded) decoded.recycle() }
    }

    /** JPEG at the same quality as the iPhone (0.78). */
    fun jpeg(bitmap: Bitmap): ByteArray =
        ByteArrayOutputStream().use { out -> bitmap.compress(Bitmap.CompressFormat.JPEG, 78, out); out.toByteArray() }
}
