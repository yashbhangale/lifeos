package com.lifeos.launcher

import android.content.Context
import android.graphics.Rect
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.ViewConfiguration
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import kotlin.math.abs

class SwipePagesLayout(context: Context, attrs: AttributeSet?) : FrameLayout(context, attrs) {
    internal var canTurn: (Int) -> Boolean = { false }
    internal var turn: (Int) -> Unit = {}
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private val swipeDistance = 54 * resources.displayMetrics.density
    private var startX = 0f
    private var startY = 0f
    private var eligible = false
    private var direction = 0

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                startX = event.x
                startY = event.y
                direction = 0
                eligible = !overHorizontalScroller(this, event.rawX.toInt(), event.rawY.toInt())
            }
            MotionEvent.ACTION_MOVE -> if (detectSwipe(event)) return true
            MotionEvent.ACTION_POINTER_DOWN, MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> eligible = false
        }
        return false
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> return eligible || super.onTouchEvent(event)
            MotionEvent.ACTION_MOVE -> if (direction == 0) detectSwipe(event)
            MotionEvent.ACTION_UP -> {
                if (direction == 0) detectSwipe(event)
                val next = direction
                direction = 0
                eligible = false
                val distance = (startX - event.x) * next
                if (next != 0 && distance >= swipeDistance &&
                    distance > abs(event.y - startY) * 1.5f && canTurn(next)) turn(next)
            }
            MotionEvent.ACTION_CANCEL, MotionEvent.ACTION_POINTER_DOWN -> {
                direction = 0
                eligible = false
            }
        }
        return true
    }

    private fun detectSwipe(event: MotionEvent): Boolean {
        if (!eligible) return false
        val x = event.x - startX
        val y = abs(event.y - startY)
        if (y > touchSlop && y >= abs(x)) eligible = false
        if (abs(x) < swipeDistance || abs(x) <= y * 1.5f) return false
        val next = if (x < 0) 1 else -1
        if (!canTurn(next)) {
            eligible = false
            return false
        }
        direction = next
        return true
    }

    private fun overHorizontalScroller(view: View, x: Int, y: Int): Boolean {
        if (!view.isShown) return false
        val bounds = Rect()
        if (!view.getGlobalVisibleRect(bounds) || !bounds.contains(x, y)) return false
        if (view is HorizontalScrollView) return true
        if (view is ViewGroup) {
            for (index in 0 until view.childCount) {
                if (overHorizontalScroller(view.getChildAt(index), x, y)) return true
            }
        }
        return false
    }
}
