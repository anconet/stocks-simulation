This is a general repo for stock related simluations

/stream
- A simulation of streaming stocks from a service.
- Pulls historical data.
- Plays the historical data out on a websocket to a front end.

/orders
- Simulates placing buy sell Limit orders.
- Requires front end to specify
    - Which stream service are we using?
        - This local streamer?
        - Alpaca
        - Etc...

