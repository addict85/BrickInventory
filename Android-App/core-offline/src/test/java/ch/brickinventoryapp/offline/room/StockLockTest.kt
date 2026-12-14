package ch.brickinventoryapp.offline.room

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The lock state of the stock database on its own, without Room: the file stands in as a flag, the
 * delayed close as a list the test runs by hand. DatabaseLockCloseTest runs the same through Room.
 *
 * Counter-checks (each alone, seen red 13.12.2026 on the named assertion):
 *   LOCK always LOCKED_BUSY (no close when idle)          → red "locked and idle, the key goes at once"
 *   LOCK always LOCKED_CLOSED (close despite running work) → red "a running operation is not cut off"
 *   no grace scheduled on the last LEAVE                   → red "the last end schedules the close"
 *   GRACE_OVER closes regardless of a new operation        → red "an operation within the grace keeps it open"
 *   ENTER on the closed file not refused                   → red "locked and closed, nothing reopens the file"
 *   ENTER without the device check (stillLocked)           → red "locked and closed, a new operation fails …":
 *                                                            StockLocked once the device is unlocked
 *   MAY_OPEN without the device check                      → red "the helper opens once the device is unlocked"
 *   ROOM_CLOSED keeps the stale count                      → red "Room's close ends a stale count"
 *   UNLOCK resets the count                                → red "unlocking keeps the running count"
 *   LEAVE counts below zero                                → red "a stale end changes nothing"
 */
class StockLockTest {
    private var open = true
    private var closes = 0
    private var deviceLocked = true
    private val graces = mutableListOf<Runnable>()
    private val gate = StockGate()
    private val lock = StockLock(
        deviceLocked = { deviceLocked },
        isOpen = { open },
        gate = gate,
        close = {
            closes++
            open = false
        },
        afterGrace = { graces += it },
    )

    private fun graceOver() {
        val due = graces.toList()
        graces.clear()
        due.forEach(Runnable::run)
    }

    @Test
    fun `locked and idle, the key goes at once and the gate closes`() {
        lock.lock()

        assertEquals("locked and idle, the key goes at once", 1, closes)
        assertEquals(StockLock.Phase.LOCKED_CLOSED, lock.state.phase)
        assertFalse(gate.open.value)
    }

    @Test
    fun `locked while busy, the close waits for the last operation and its grace`() {
        lock.enter()
        lock.enter()
        lock.lock()
        assertEquals("a running operation is not cut off", 0, closes)
        assertEquals(StockLock.State(StockLock.Phase.LOCKED_BUSY, 2), lock.state)

        lock.leave()
        assertTrue("one operation still runs", graces.isEmpty())
        lock.leave()
        assertEquals("the last end schedules the close", 1, graces.size)
        assertEquals("not inline: Room's refresh behind the commit still needs the file", 0, closes)

        graceOver()
        assertEquals(1, closes)
        assertEquals(StockLock.Phase.LOCKED_CLOSED, lock.state.phase)
    }

    @Test
    fun `an operation within the grace keeps the database open`() {
        lock.enter()
        lock.lock()
        lock.leave()
        lock.enter()

        graceOver()

        assertEquals("an operation within the grace keeps it open", 0, closes)
        assertEquals(StockLock.State(StockLock.Phase.LOCKED_BUSY, 1), lock.state)
    }

    @Test
    fun `locked and closed, a new operation fails until the device is unlocked`() {
        lock.lock()

        assertThrows("locked and closed, nothing reopens the file", StockLocked::class.java) { lock.enter() }
        assertFalse(lock.mayOpen())
        assertEquals("a refused operation is not counted", 0, lock.state.running)

        deviceLocked = false
        lock.enter()
        assertEquals("unlocked without the broadcast, it opens", StockLock.State(StockLock.Phase.OPEN, 1), lock.state)
        assertTrue(gate.open.value)
    }

    @Test
    fun `the helper opens once the device is unlocked, even without the broadcast`() {
        lock.lock()
        deviceLocked = false

        assertTrue("the helper opens once the device is unlocked", lock.mayOpen())
        assertEquals(StockLock.Phase.OPEN, lock.state.phase)
        assertTrue(gate.open.value)
    }

    @Test
    fun `Room's auto-close ends a stale count and closes while locked`() {
        lock.enter()
        lock.lock()

        lock.roomClosed()

        assertEquals("Room's close ends a stale count", StockLock.State(StockLock.Phase.LOCKED_CLOSED, 0), lock.state)
        assertEquals(1, closes)
    }

    @Test
    fun `an end after Room's close is stale and cannot open a later close early`() {
        lock.enter()
        lock.lock()
        lock.roomClosed()

        lock.leave()

        assertEquals("a stale end changes nothing", StockLock.State(StockLock.Phase.LOCKED_CLOSED, 0), lock.state)
        assertTrue("and schedules no second close", graces.isEmpty())
        deviceLocked = false
        lock.unlock()
        open = true
        lock.enter()
        lock.lock()
        assertEquals("a running operation is still not cut off", StockLock.State(StockLock.Phase.LOCKED_BUSY, 1), lock.state)
    }

    @Test
    fun `unlocking opens the gate and keeps the running count`() {
        lock.enter()
        lock.lock()

        lock.unlock()

        assertEquals("unlocking keeps the running count", StockLock.State(StockLock.Phase.OPEN, 1), lock.state)
        assertTrue(gate.open.value)
        lock.leave()
        assertTrue("unlocked, the last end schedules nothing", graces.isEmpty())
    }
}
