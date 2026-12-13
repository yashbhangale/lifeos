package com.lifeos.launcher

import android.animation.ValueAnimator
import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.os.BatteryManager
import android.text.TextUtils
import android.util.AttributeSet
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

internal fun View.revealHud() {
    if (!ValueAnimator.areAnimatorsEnabled()) return
    animate().cancel()
    alpha = .72f
    translationY = 7 * resources.displayMetrics.density
    animate().alpha(1f).translationY(0f).setDuration(180).start()
}

internal fun LinearLayout.hudSegments(labels: List<String>, current: Int, select: (Int) -> Unit) {
    val activity = context as Activity
    removeAllViews()
    labels.forEachIndexed { index, label ->
        addView(Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
            text = label
            isAllCaps = false
            isSelected = index == current
            textSize = 13f
            minWidth = 0
            minimumWidth = 0
            minHeight = 0
            setPadding(activity.dp(2), 0, activity.dp(2), 0)
            setTextColor(activity.getColor(if (isSelected) R.color.cyan else R.color.muted))
            setBackgroundResource(R.drawable.hud_nav_item)
            setOnClickListener { if (index != current) select(index) }
        }, LinearLayout.LayoutParams(0, activity.dp(46), 1f).apply {
            if (index != labels.lastIndex) marginEnd = activity.dp(3)
        })
    }
}

internal fun LinearLayout.hudSection(title: String): TextView = label(title, 13f, true).apply {
    val host = context as Activity
    typeface = Typeface.MONOSPACE
    letterSpacing = .08f
    setPadding(0, host.dp(12), 0, host.dp(6))
    androidx.core.view.ViewCompat.setAccessibilityHeading(this, true)
}

internal fun LinearLayout.hudPanel(): LinearLayout {
    val activity = context as Activity
    return LinearLayout(activity).apply {
        orientation = LinearLayout.VERTICAL
        setBackgroundResource(R.drawable.hud_panel)
        setPadding(activity.dp(12), activity.dp(7), activity.dp(12), activity.dp(8))
        this@hudPanel.addView(this, LinearLayout.LayoutParams(-1, -2).apply {
            bottomMargin = activity.dp(8)
        })
    }
}

internal data class HudItem(val title: String, val summary: String? = null, val click: (() -> Unit)? = null)

internal fun LinearLayout.hudGrid(items: List<HudItem>) {
    val activity = context as Activity
    val fontScale = resources.configuration.fontScale
    val columns = if (fontScale >= 1.4f) 1 else 2
    items.chunked(columns).forEach { pair ->
        val row = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            isBaselineAligned = false
        }
        addView(row, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = activity.dp(7) })
        pair.forEachIndexed { index, item ->
            val tile = LinearLayout(activity).apply {
                orientation = LinearLayout.VERTICAL
                minimumHeight = activity.dp(if (item.summary == null) 48 else 65)
                gravity = android.view.Gravity.CENTER_VERTICAL
                setPadding(activity.dp(11), activity.dp(4), activity.dp(10), activity.dp(6))
                setBackgroundResource(R.drawable.hud_panel)
                item.click?.let { select ->
                    isFocusable = true
                    foreground = android.graphics.drawable.RippleDrawable(
                        ColorStateList.valueOf(0x2572EEFF), null, android.graphics.drawable.ColorDrawable(-1)
                    )
                    setOnClickListener { select() }
                }
            }
            row.addView(tile, LinearLayout.LayoutParams(0, -1, 1f).apply {
                if (index == 0 && columns == 2) marginEnd = activity.dp(7)
            })
            tile.label(item.title, 14f, true).apply {
                maxLines = 2
                ellipsize = TextUtils.TruncateAt.END
                setPadding(0, 0, 0, 0)
            }
            item.summary?.let { summary ->
                tile.label(summary, 16f).apply {
                    setTextColor(activity.getColor(R.color.text))
                    setPadding(0, activity.dp(2), 0, 0)
                }
            }
        }
        if (pair.size != columns) row.addView(View(activity), LinearLayout.LayoutParams(0, 1, 1f))
    }
}

class BatteryDial(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val outline = RectF()
    private val primary = context.getColor(R.color.cyan)
    private val grid = context.getColor(R.color.hud_grid)
    private val muted = context.getColor(R.color.muted)
    private var level = -1
    private var fraction = 0f
    private var animation: ValueAnimator? = null

    fun read(animate: Boolean) {
        level = context.getSystemService(BatteryManager::class.java)
            .getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        val target = if (level in 0..100) level / 100f else 0f
        contentDescription = if (level in 0..100) "Battery $level percent" else "Battery level unavailable"
        animation?.cancel()
        if (animate && ValueAnimator.areAnimatorsEnabled()) {
            animation = ValueAnimator.ofFloat(0f, target).apply {
                duration = 420
                addUpdateListener { fraction = it.animatedValue as Float; invalidate() }
                start()
            }
        } else {
            fraction = target
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        val size = min(width, height).toFloat()
        val centerX = width / 2f
        val centerY = height / 2f - size * .055f
        val radius = size * .38f
        paint.style = Paint.Style.STROKE
        paint.strokeWidth = size * .018f
        paint.color = grid
        outline.set(centerX - radius, centerY - radius, centerX + radius, centerY + radius)
        canvas.drawArc(outline, 142f, 256f, false, paint)
        for (step in 0..16) {
            val angle = Math.toRadians((142 + 16 * step).toDouble())
            val dx = cos(angle).toFloat()
            val dy = sin(angle).toFloat()
            canvas.drawLine(centerX + dx * radius * 1.10f, centerY + dy * radius * 1.10f,
                centerX + dx * radius * 1.21f, centerY + dy * radius * 1.21f, paint)
        }
        paint.color = primary
        paint.strokeWidth = size * .037f
        paint.strokeCap = Paint.Cap.ROUND
        canvas.drawArc(outline, 142f, 256f * fraction, false, paint)
        paint.style = Paint.Style.FILL
        paint.textAlign = Paint.Align.CENTER
        paint.typeface = Typeface.MONOSPACE
        paint.textSize = size * .25f
        canvas.drawText(if (level in 0..100) "$level%" else "—", centerX, centerY + size * .075f, paint)
        paint.color = muted
        paint.textSize = size * .119f
        canvas.drawText("BATTERY", centerX, centerY + size * .49f, paint)
    }

    override fun onDetachedFromWindow() {
        animation?.cancel()
        super.onDetachedFromWindow()
    }
}

internal data class HudPoint(val value: Double?, val label: String)

internal class HudChart(context: Context, private val points: List<HudPoint>, private val line: Boolean) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val cyan = context.getColor(R.color.cyan)
    private val grid = context.getColor(R.color.hud_grid)
    private val muted = context.getColor(R.color.muted)
    private val rect = RectF()

    override fun onDraw(canvas: Canvas) {
        if (points.isEmpty()) return
        val values = points.mapNotNull { it.value }
        if (values.isEmpty()) return
        val density = resources.displayMetrics.density
        val top = 8 * density
        val bottom = height - 23 * density
        val start = 11 * density
        val usable = (width - 22 * density).coerceAtLeast(1f)
        val step = usable / points.size
        val low = if (line) values.minOrNull() ?: 0.0 else 0.0
        val high = values.maxOrNull() ?: 0.0
        val range = abs(high - low).coerceAtLeast(1.0)
        paint.style = Paint.Style.FILL
        paint.strokeWidth = density
        paint.color = grid
        for (index in 0..3) {
            val y = top + (bottom - top) * index / 3
            canvas.drawLine(start, y, start + usable, y, paint)
        }
        var previous: Pair<Float, Float>? = null
        for ((index, point) in points.withIndex()) {
            val x = start + step * (index + .5f)
            val y = point.value?.let { bottom - ((it - low) / range).toFloat() * (bottom - top) }
            paint.color = cyan
            if (y != null) {
                if (line) {
                    paint.strokeWidth = 2 * density
                    previous?.let { canvas.drawLine(it.first, it.second, x, y, paint) }
                    canvas.drawCircle(x, y, 2.4f * density, paint)
                } else {
                    rect.set(x - step * .23f, y.coerceAtMost(bottom - 2 * density), x + step * .23f, bottom)
                    canvas.drawRoundRect(rect, 2 * density, 2 * density, paint)
                }
                previous = x to y
            } else previous = null
            if (point.label.isNotBlank()) {
                paint.color = muted
                paint.textAlign = Paint.Align.CENTER
                paint.typeface = Typeface.MONOSPACE
                paint.textSize = 10 * density
                canvas.drawText(point.label, x, height - 6 * density, paint)
            }
        }
    }
}
