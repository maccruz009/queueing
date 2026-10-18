FROM php:8.2-cli-bookworm

ARG UID=1000
ARG GID=1000

RUN apt-get update && apt-get install -y --no-install-recommends \
        git unzip libzip-dev libicu-dev \
    && rm -rf /var/lib/apt/lists/*

RUN docker-php-ext-install -j"$(nproc)" pdo_mysql zip intl bcmath pcntl

COPY --from=composer:2 /usr/bin/composer /usr/bin/composer

# Run as the host user so files written to the bind mount stay editable
RUN groupadd -g ${GID} app && useradd -u ${UID} -g app -m app
USER app

WORKDIR /var/www/html

EXPOSE 8000
CMD ["php", "artisan", "serve", "--host=0.0.0.0", "--port=8000"]
