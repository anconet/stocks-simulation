This is the specification for the stream server.

# General Behavior
- This frontend sends a websocket connection request.
- The frontend then sends a command to subscribe to a stream
    - stock ticker
    - Interval
        10 second, 1 minute, 1 hour, 1 day
    - Date and Time Range
    - Playback speed up
        -  True: then candles play back at a rate of 1 candle per 10 seconds.
- The app then fetches data via stocks-yahoo/historicals.
- The app then plays back the candles at the correct speed over the websocket.

# Compose files
The compose files start the stream service. The historicals service is
provided separately by the surrounding deployment.
