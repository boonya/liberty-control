package dev.boonya.libertycontrol.protocol

internal enum class A3957ModeSetting {
    MANUAL_STRENGTH,
    ADAPTIVE_STRENGTH,
    TRANSPARENCY_PROFILE,
    ANC_PROFILE,
    WIND_SUPPRESSION,
    TRANSPORTATION_PROFILE,
}

internal sealed interface A3957ModeComparison {
    enum class Inconclusive : A3957ModeComparison {
        WRONG_LENGTH,
        UNSUPPORTED_ENCODING,
        OPAQUE_SENSITIVITY_CHANGED,
    }

    /** Empty changedSettings means observed equality only, including for dormant settings. */
    data class Compared(
        val before: A3957Ambient,
        val after: A3957Ambient,
        val changedSettings: Set<A3957ModeSetting>,
        val windDetectionChanged: Boolean,
    ) : A3957ModeComparison
}

/**
 * Offline comparison of two seven-byte blocks from already validated A3957 observations.
 * This only checks the local encoding subset, not the enclosing frame, device, timing,
 * causality, or firmware persistence. Never supplies bytes to send to a device.
 */
internal fun compareA3957Modes(before: ByteArray, after: ByteArray): A3957ModeComparison {
    if (before.size != 7 || after.size != 7) return A3957ModeComparison.Inconclusive.WRONG_LENGTH
    val first = decodeModeObservation(before) ?: return A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING
    val second = decodeModeObservation(after) ?: return A3957ModeComparison.Inconclusive.UNSUPPORTED_ENCODING
    // The pin reads sensitivity as u8 without establishing its value domain or stability.
    if (first.opaqueSensitivity != second.opaqueSensitivity) {
        return A3957ModeComparison.Inconclusive.OPAQUE_SENSITIVITY_CHANGED
    }

    return A3957ModeComparison.Compared(
        before = first.ambient,
        after = second.ambient,
        changedSettings = buildSet {
            if (first.manual != second.manual) add(A3957ModeSetting.MANUAL_STRENGTH)
            if (first.adaptive != second.adaptive) add(A3957ModeSetting.ADAPTIVE_STRENGTH)
            if (first.transparency != second.transparency) add(A3957ModeSetting.TRANSPARENCY_PROFILE)
            if (first.anc != second.anc) add(A3957ModeSetting.ANC_PROFILE)
            if (first.windSuppression != second.windSuppression) add(A3957ModeSetting.WIND_SUPPRESSION)
            if (first.transportation != second.transportation) add(A3957ModeSetting.TRANSPORTATION_PROFILE)
        },
        windDetectionChanged = first.windDetected != second.windDetected,
    )
}

internal class ModeObservation(
    val ambient: A3957Ambient,
    val manual: Int,
    val adaptive: Int,
    val transparency: Int,
    val anc: Int,
    val windSuppression: Boolean,
    val windDetected: Boolean,
    val opaqueSensitivity: Int,
    val transportation: Int,
)

// OpenSCQ30 PROTO-01 pin: A3957 SoundModes and common packed strengths/WindNoise.
internal fun decodeModeObservation(bytes: ByteArray): ModeObservation? {
    if (bytes.size != 7) return null
    val ambient = when (bytes.octet(0)) {
        0 -> A3957Ambient.ANC
        1 -> A3957Ambient.TRANSPARENCY
        2 -> A3957Ambient.NORMAL
        else -> return null
    }
    val strengths = bytes.octet(1)
    val manual = strengths ushr 4
    val adaptive = strengths and 0x0f
    val transparency = bytes.octet(2)
    val anc = bytes.octet(3)
    val wind = bytes.octet(4)
    val transportation = bytes.octet(6)
    // Reject even unchanged unsupported encodings; never default or clamp them.
    if (manual !in 1..5 || adaptive !in 0..2 || transparency !in 0..1 ||
        anc !in 0..2 || wind and 0xfc != 0 || (transportation != 0 && transportation != 3)
    ) return null
    return ModeObservation(
        ambient, manual, adaptive, transparency, anc, wind and 1 != 0, wind and 2 != 0,
        bytes.octet(5), transportation,
    )
}
