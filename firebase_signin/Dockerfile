ARG BUILD_FROM
FROM ${BUILD_FROM}

RUN apk add --no-cache python3

COPY server.py /opt/server.py
COPY www /opt/www

CMD [ "python3", "/opt/server.py" ]
