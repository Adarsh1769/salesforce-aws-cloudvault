export class MockPutObjectCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockGetObjectCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockDeleteObjectCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockPutCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockQueryCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockGetCommand {
  constructor(input) {
    this.input = input;
  }
}

export class MockDeleteCommand {
  constructor(input) {
    this.input = input;
  }
}

export function createMockDeps(overrides = {}) {
  const s3Calls = [];
  const ddbCalls = [];
  const signedCalls = [];

  return {
    s3Calls,
    ddbCalls,
    signedCalls,
    PutObjectCommand: MockPutObjectCommand,
    GetObjectCommand: MockGetObjectCommand,
    DeleteObjectCommand: MockDeleteObjectCommand,
    PutCommand: MockPutCommand,
    QueryCommand: MockQueryCommand,
    GetCommand: MockGetCommand,
    DeleteCommand: MockDeleteCommand,
    s3Client: {
      send: async (cmd) => {
        s3Calls.push(cmd);
        if (overrides.onS3Send) {
          return overrides.onS3Send(cmd);
        }
        return {};
      }
    },
    docClient: {
      send: async (cmd) => {
        ddbCalls.push(cmd);
        if (overrides.onDdbSend) {
          return overrides.onDdbSend(cmd);
        }
        return {};
      }
    },
    getSignedUrl: async (_client, cmd, opts) => {
      signedCalls.push({ cmd, opts });
      if (overrides.onGetSignedUrl) {
        return overrides.onGetSignedUrl(cmd, opts);
      }
      const key = encodeURIComponent(cmd.input.Key);
      return `https://mock-bucket.s3.us-east-1.amazonaws.com/${key}?X-Amz-Expires=${opts.expiresIn}`;
    }
  };
}
