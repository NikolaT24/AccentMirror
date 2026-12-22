"""Errors whose fixed, recording-independent messages may reach the studio."""


class SpeechInputError(ValueError):
    """The speaker can correct this by changing their input and retrying."""
