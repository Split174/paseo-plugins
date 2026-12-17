FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssh-server util-linux && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --home-dir /tmp/paseo-ssh-test-home --shell /bin/bash sshfixture \
    && passwd -d sshfixture && mkdir -p /run/sshd
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
USER sshfixture
ENV PASEO_TEST_SSHD=/usr/sbin/sshd PASEO_TEST_DISPOSABLE_HOME=/tmp/paseo-ssh-test-home
CMD ["npm", "run", "test:integration"]
