#include <Wire.h>
#include <DHT.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#define SLAVE_ADDR 0x08

// --- GIỮ NGUYÊN SƠ ĐỒ CHÂN CŨ CỦA BẠN (A4=SDA, A5=SCL cho I2C) ---
#define DHTPIN   5       // Cảm biến DHT11 (S1)
#define DHTTYPE  DHT11
#define PIR1_PIN 4       // Cảm biến chuyển động PIR 1 (S2)
#define PIR2_PIN 3       // Cảm biến chuyển động PIR 2 (S2)
#define LED_PIN  6       // Chân PWM ~6 chỉnh độ sáng 0-100%
#define SW2_PIN  7       // Công tắc vật lý 2 (Đóng cửa)
#define SW1_PIN  10      // Công tắc vật lý 1 (Mở cửa)
#define IN1_PIN  11      // L298N IN1 (Chân PWM ~11)
#define IN2_PIN  12      // L298N IN2

// --- CÁC MỐC THỜI GIAN ---
const unsigned long MOTOR_RUN_MS    = 1500UL; // Thời gian quay mở/đóng cửa (ms)
const unsigned long AUTO_CLOSE_MS   = 5000UL; // Tự đóng sau 5s hết chuyển động PIR
const unsigned long BTN_DEBOUNCE_MS = 40UL;   // Chống dội nút nhấn không chặn

DHT dht(DHTPIN, DHTTYPE);

// --- HÀNG ĐỢI I2C AN TOÀN CHO NGẮT (ISR-SAFE, GIỚI HẠN 32 BYTE CỦA UNO) ---
#define RX_Q_SIZE  6
#define ACK_Q_SIZE 6

volatile uint8_t rxHead = 0, rxTail = 0;
char rxQueue[RX_Q_SIZE][33];

volatile uint8_t ackHead = 0, ackTail = 0;
char ackQueue[ACK_Q_SIZE][32];

// Gói cảm biến gửi sang ESP32: "S,<temp>,<hum>,<pir>,<door>,<led>"
char i2cPayload[32] = "S,E,E,0,0,0";

// Bộ đệm nhận lệnh từ Serial Monitor không chặn
char serialBuf[33];
uint8_t serialIdx = 0;

// --- THÔNG SỐ CẤU HÌNH ĐỘNG TỪ WEB CONFIG ---
enum DhtMode { DHT_BOTH, DHT_TEMP, DHT_HUM };
DhtMode dhtMode = DHT_BOTH;

int motorSpeedPercent  = 100;       // Tốc độ động cơ A1 (0 - 100%)
int lightBrightPercent = 100;       // Độ sáng đèn A2 (0 - 100%)
unsigned long s1Interval = 5000UL;  // Chu kỳ đọc cảm biến 1 - DHT11 (ms)
unsigned long s2Interval = 500UL;   // Tốc độ quét cảm biến 2 - PIR 1 & 2 (ms)

// --- BIẾN TRẠNG THÁI HOẠT ĐỘNG ---
unsigned long lastS1ReadTime = 0;
unsigned long lastS2ReadTime = 0;
unsigned long motorStartTime = 0;
unsigned long pirClearSince  = 0;

bool firstDhtDone  = false;
bool motorRunning  = false;
bool doorOpenState = false; // false = Đóng (0), true = Mở (1)
bool ledState      = false; // false = Tắt (0), true = Bật (1)
bool autoDoorByPir = false;
bool autoLedByPir  = false;

char tempStr[8] = "E";
char humStr[8]  = "E";
int  lastMotion = 0;

struct ButtonDebounce {
  uint8_t pin;
  int lastReading;
  int stableState;
  unsigned long lastChange;
};

ButtonDebounce sw1 = { SW1_PIN, HIGH, HIGH, 0 };
ButtonDebounce sw2 = { SW2_PIN, HIGH, HIGH, 0 };

// =====================================================================
// HÀM TIỆN ÍCH CẬP NHẬT GÓI TIN & HÀNG ĐỢI
// =====================================================================
void trimLeadingSpaces(char* s) {
  char* p = s;
  while (*p == ' ') p++;
  if (p != s) memmove(s, p, strlen(p) + 1);
}

void capNhatPayloadI2C() {
  char tmp[32];
  snprintf(tmp, sizeof(tmp), "S,%s,%s,%d,%d,%d",
           tempStr,
           humStr,
           lastMotion,
           doorOpenState ? 1 : 0,
           ledState ? 1 : 0);

  noInterrupts();
  strncpy(i2cPayload, tmp, 31);
  i2cPayload[31] = '\0';
  interrupts();
}

void enqueueAck(const char* msg) {
  noInterrupts();
  uint8_t nextHead = (ackHead + 1) % ACK_Q_SIZE;
  if (nextHead != ackTail) {
    strncpy(ackQueue[ackHead], msg, 31);
    ackQueue[ackHead][31] = '\0';
    ackHead = nextHead;
  }
  interrupts();
}

// =====================================================================
// ĐIỀU KHIỂN ĐÈN & ĐỘNG CƠ L298N (2 CHÂN: IN1 PWM ~11, IN2 = 12)
// =====================================================================
void apDungDoSangDen() {
  if (ledState) {
    int pwmVal = map(lightBrightPercent, 0, 100, 0, 255);
    analogWrite(LED_PIN, pwmVal);
  } else {
    analogWrite(LED_PIN, 0);
  }
}

void dungMotor() {
  digitalWrite(IN1_PIN, LOW);
  digitalWrite(IN2_PIN, LOW);
  motorRunning = false;
  Serial.println(F("-> Motor: DUNG"));
}

void moCua(bool syncLed) {
  if (motorSpeedPercent <= 0) return;
  doorOpenState = true;
  if (syncLed) {
    ledState = true;
    apDungDoSangDen();
  }

  // Ngắt nhanh cả 2 chân trước khi đảo chiều để tránh xung nhiễu trên L298N
  digitalWrite(IN1_PIN, LOW);
  digitalWrite(IN2_PIN, LOW);
  int pwmSpeed = map(motorSpeedPercent, 0, 100, 0, 255);
  digitalWrite(IN2_PIN, LOW);
  analogWrite(IN1_PIN, pwmSpeed);
  motorRunning = true;
  motorStartTime = millis();

  capNhatPayloadI2C();
  Serial.print(F("-> Motor: MO CUA | Toc do: "));
  Serial.print(motorSpeedPercent);
  Serial.println(F("%"));
}

void dongCua(bool syncLed) {
  if (motorSpeedPercent <= 0) return;
  doorOpenState = false;
  if (syncLed) {
    ledState = false;
    apDungDoSangDen();
  }

  digitalWrite(IN1_PIN, LOW);
  digitalWrite(IN2_PIN, LOW);
  int pwmSpeed = map(motorSpeedPercent, 0, 100, 0, 255);
  digitalWrite(IN2_PIN, HIGH);
  analogWrite(IN1_PIN, 255 - pwmSpeed);
  motorRunning = true;
  motorStartTime = millis();

  capNhatPayloadI2C();
  Serial.print(F("-> Motor: DONG CUA | Toc do: "));
  Serial.print(motorSpeedPercent);
  Serial.println(F("%"));
}

void setLed(bool state) {
  ledState = state;
  apDungDoSangDen();
  capNhatPayloadI2C();
  Serial.print(ledState ? F("-> LED: BAT | Do sang: ") : F("-> LED: TAT | Do sang: "));
  Serial.print(lightBrightPercent);
  Serial.println(F("%"));
}

// =====================================================================
// SỰ KIỆN NGẮT I2C (KHÔNG DÙNG String, Serial, delay TRONG ĐÂY)
// =====================================================================
void requestEvent() {
  const char* src = i2cPayload;
  if (ackHead != ackTail) {
    src = ackQueue[ackTail];
    ackTail = (ackTail + 1) % ACK_Q_SIZE;
  }

  uint8_t out[32];
  uint8_t len = 0;
  while (len < 31 && src[len] != '\0') {
    out[len] = (uint8_t)src[len];
    len++;
  }
  out[len++] = '\0';
  Wire.write(out, len);
}

void receiveEvent(int /*numBytes*/) {
  uint8_t nextHead = (rxHead + 1) % RX_Q_SIZE;
  if (nextHead == rxTail) {
    while (Wire.available()) Wire.read(); // Hàng đợi đầy -> xả bỏ byte thừa
    return;
  }

  uint8_t idx = 0;
  while (Wire.available()) {
    char c = (char)Wire.read();
    if (idx < 32 && c != '\r' && c != '\n') {
      rxQueue[rxHead][idx++] = c;
    }
  }
  if (idx > 0) {
    rxQueue[rxHead][idx] = '\0';
    rxHead = nextHead;
  }
}

// =====================================================================
// PHÂN TÍCH & XỬ LÝ LỆNH (TỪ ESP32 QUA I2C & TỪ SERIAL)
// =====================================================================
int parseClampedInt(const char* p, int minVal, int maxVal, int fallback) {
  while (*p && (*p < '0' || *p > '9') && *p != '-') p++;
  if (!*p) return fallback;
  long v = atol(p);
  if (v < minVal) v = minVal;
  if (v > maxVal) v = maxVal;
  return (int)v;
}

unsigned long parseClampedUlong(const char* p, unsigned long minVal, unsigned long maxVal, unsigned long fallback) {
  while (*p && (*p < '0' || *p > '9')) p++;
  if (!*p) return fallback;
  long v = atol(p);
  if (v < (long)minVal) return minVal;
  if (v > (long)maxVal) return maxVal;
  return (unsigned long)v;
}

void xuLyChuoiLenh(char* cmd) {
  // Cắt khoảng trắng đầu/cuối
  while (*cmd == ' ' || *cmd == '\t') cmd++;
  size_t len = strlen(cmd);
  while (len > 0 && (cmd[len - 1] == ' ' || cmd[len - 1] == '\t')) {
    cmd[--len] = '\0';
  }
  if (len == 0) return;

  Serial.print(F("[CMD] "));
  Serial.println(cmd);

  char ack[32];

  // 1. Yêu cầu đồng bộ trạng thái ngay sau khi ESP32 boot/reconnect
  if (strcmp(cmd, "Q") == 0) {
    snprintf(ack, sizeof(ack), "A,sync,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
    enqueueAck(ack);
    return;
  }

  // 2. Lệnh LED mới từ ESP32: "L,<cmdId>,<0|1>"
  if (strncmp(cmd, "L,", 2) == 0) {
    const char* pId = cmd + 2;
    const char* comma = strchr(pId, ',');
    if (comma != NULL && (comma[1] == '0' || comma[1] == '1') && comma[2] == '\0') {
      char cmdId[24];
      size_t idLen = (size_t)(comma - pId);
      if (idLen >= sizeof(cmdId)) idLen = sizeof(cmdId) - 1;
      memcpy(cmdId, pId, idLen);
      cmdId[idLen] = '\0';

      autoLedByPir = false;
      setLed(comma[1] == '1');
      snprintf(ack, sizeof(ack), "A,%s,%d", cmdId, ledState ? 1 : 0);
      enqueueAck(ack);
    }
    return;
  }

  // 3. Lệnh Cửa mới từ ESP32: "D,<cmdId>,<0|1>"
  if (strncmp(cmd, "D,", 2) == 0) {
    const char* pId = cmd + 2;
    const char* comma = strchr(pId, ',');
    if (comma != NULL && (comma[1] == '0' || comma[1] == '1') && comma[2] == '\0') {
      char cmdId[24];
      size_t idLen = (size_t)(comma - pId);
      if (idLen >= sizeof(cmdId)) idLen = sizeof(cmdId) - 1;
      memcpy(cmdId, pId, idLen);
      cmdId[idLen] = '\0';

      // Vẫn trả AD với trạng thái hiện có nếu động cơ bị khóa.
      if (motorSpeedPercent > 0) {
        autoDoorByPir = false;
        autoLedByPir = false;
        if (comma[1] == '1') moCua(true);
        else dongCua(true);
      }

      snprintf(ack, sizeof(ack), "AD,%s,%d,%d", cmdId, doorOpenState ? 1 : 0, ledState ? 1 : 0);
      enqueueAck(ack);
    }
    return;
  }

  // 4. Lệnh điều khiển cũ ('0'..'5') để vẫn test nhanh qua Serial
  if (len == 1 && cmd[0] >= '0' && cmd[0] <= '5') {
    switch (cmd[0]) {
      case '0': dungMotor(); break;
      case '1':
      case '2':
        if (motorSpeedPercent > 0) {
          autoDoorByPir = autoLedByPir = false;
          if (cmd[0] == '1') moCua(true);
          else dongCua(true);
        }
        break;
      case '3': autoLedByPir = false; setLed(!ledState); break;
      case '4': autoLedByPir = false; setLed(true); break;
      case '5': autoLedByPir = false; setLed(false); break;
    }
    snprintf(ack, sizeof(ack), "A,sync,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
    enqueueAck(ack);
    return;
  }

  // 5. Cấu hình tốc độ động cơ: "S:<0..100>"
  if (strncmp(cmd, "S:", 2) == 0) {
    motorSpeedPercent = parseClampedInt(cmd + 2, 0, 100, motorSpeedPercent);
    if (motorRunning) {
      if (motorSpeedPercent <= 0) {
        dungMotor();
      } else {
        int pwmSpeed = map(motorSpeedPercent, 0, 100, 0, 255);
        if (doorOpenState) {
          digitalWrite(IN2_PIN, LOW);
          analogWrite(IN1_PIN, pwmSpeed);
        } else {
          digitalWrite(IN2_PIN, HIGH);
          analogWrite(IN1_PIN, 255 - pwmSpeed);
        }
      }
    }
    Serial.print(F("-> Config Toc do dong co: "));
    Serial.print(motorSpeedPercent);
    Serial.println(F("%"));
    return;
  }

  // 6. Cấu hình độ sáng đèn: "L:<0..100>"
  if (strncmp(cmd, "L:", 2) == 0) {
    lightBrightPercent = parseClampedInt(cmd + 2, 0, 100, lightBrightPercent);
    apDungDoSangDen();
    Serial.print(F("-> Config Do sang den: "));
    Serial.print(lightBrightPercent);
    Serial.println(F("%"));
    return;
  }

  // 7. Cấu hình cảm biến: chấp nhận cả "C:BOTH,5000,500" lẫn "C:BOTH|5000|500"
  if (strncmp(cmd, "C:", 2) == 0) {
    const char* body = cmd + 2;
    if (strstr(body, "BOTH") != NULL) dhtMode = DHT_BOTH;
    else if (strstr(body, "TEMP") != NULL) dhtMode = DHT_TEMP;
    else if (strstr(body, "HUM") != NULL) dhtMode = DHT_HUM;

    const char* p1 = strpbrk(body, ",|");
    if (p1 != NULL) {
      s1Interval = parseClampedUlong(p1 + 1, 2000UL, 60000UL, s1Interval);
      const char* p2 = strpbrk(p1 + 1, ",|");
      if (p2 != NULL) {
        s2Interval = parseClampedUlong(p2 + 1, 100UL, 30000UL, s2Interval);
      }
    }
    // Giữ mốc lần đọc trước để không đọc lại DHT11 trong vòng 2 giây.
    capNhatPayloadI2C();

    Serial.print(F("-> Config Cam bien: Mode="));
    Serial.print((int)dhtMode);
    Serial.print(F(" | S1="));
    Serial.print(s1Interval);
    Serial.print(F("ms | S2="));
    Serial.print(s2Interval);
    Serial.println(F("ms"));
  }
}

// =====================================================================
// CHỐNG DỘI CÔNG TẮC VẬT LÝ (NON-BLOCKING)
// =====================================================================
bool checkButtonPressed(ButtonDebounce& b, unsigned long now) {
  int reading = digitalRead(b.pin);
  if (reading != b.lastReading) {
    b.lastChange = now;
    b.lastReading = reading;
  }
  if ((now - b.lastChange) >= BTN_DEBOUNCE_MS && reading != b.stableState) {
    b.stableState = reading;
    if (b.stableState == LOW) return true; // Cạnh nhấn xuống GND
  }
  return false;
}

// =====================================================================
// SETUP & LOOP
// =====================================================================
void setup() {
  Serial.begin(9600);
  dht.begin();

  pinMode(PIR1_PIN, INPUT);
  pinMode(PIR2_PIN, INPUT);
  pinMode(SW1_PIN, INPUT_PULLUP);
  pinMode(SW2_PIN, INPUT_PULLUP);
  pinMode(LED_PIN, OUTPUT);
  pinMode(IN1_PIN, OUTPUT);
  pinMode(IN2_PIN, OUTPUT);

  analogWrite(LED_PIN, 0);
  dungMotor();
  capNhatPayloadI2C();

  Wire.begin(SLAVE_ADDR);
  Wire.onRequest(requestEvent);
  Wire.onReceive(receiveEvent);

  Serial.println(F("=== ARDUINO SLAVE (0x08) SAN SANG ==="));
}

void loop() {
  unsigned long now = millis();

  // 1. Xử lý công tắc vật lý SW1 (Mở cửa) & SW2 (Đóng cửa)
  if (checkButtonPressed(sw1, now) && motorSpeedPercent > 0) {
    autoDoorByPir = false;
    autoLedByPir = false;
    moCua(true);
    char ack[32];
    snprintf(ack, sizeof(ack), "A,btn,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
    enqueueAck(ack);
  }

  if (checkButtonPressed(sw2, now) && motorSpeedPercent > 0) {
    autoDoorByPir = false;
    autoLedByPir = false;
    dongCua(true);
    char ack[32];
    snprintf(ack, sizeof(ack), "A,btn,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
    enqueueAck(ack);
  }

  // 2. Xử lý toàn bộ lệnh nhận từ ESP32 qua hàng đợi I2C
  char cmdBuf[33];
  bool hasCmd = false;
  do {
    noInterrupts();
    if (rxHead != rxTail) {
      strncpy(cmdBuf, rxQueue[rxTail], 32);
      cmdBuf[32] = '\0';
      rxTail = (rxTail + 1) % RX_Q_SIZE;
      hasCmd = true;
    } else {
      hasCmd = false;
    }
    interrupts();

    if (hasCmd) xuLyChuoiLenh(cmdBuf);
  } while (hasCmd);

  // 3. Nhận lệnh test từ Serial Monitor (không chặn loop)
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      if (serialIdx > 0) {
        serialBuf[serialIdx] = '\0';
        xuLyChuoiLenh(serialBuf);
        serialIdx = 0;
      }
    } else if (serialIdx < 32) {
      serialBuf[serialIdx++] = c;
    }
  }

  // 4. Dừng động cơ sau 1.5 giây quay mở/đóng cửa
  // Lệnh có thể vừa đặt motorStartTime sau mốc now ở đầu vòng lặp.
  now = millis();
  if (motorRunning && (now - motorStartTime >= MOTOR_RUN_MS)) {
    dungMotor();
  }

  // 5. Đọc cảm biến 1 (DHT11) theo chu kỳ s1Interval
  if (!firstDhtDone || (now - lastS1ReadTime >= s1Interval)) {
    firstDhtDone = true;
    lastS1ReadTime = now;

    if (dhtMode == DHT_HUM) {
      strcpy(tempStr, "OFF");
    } else {
      float t = dht.readTemperature();
      if (isnan(t)) {
        strcpy(tempStr, "E");
      } else {
        dtostrf(t, 0, 1, tempStr);
        trimLeadingSpaces(tempStr);
      }
    }

    if (dhtMode == DHT_TEMP) {
      strcpy(humStr, "OFF");
    } else {
      float h = dht.readHumidity();
      if (isnan(h)) {
        strcpy(humStr, "E");
      } else {
        dtostrf(h, 0, 0, humStr);
        trimLeadingSpaces(humStr);
      }
    }

    capNhatPayloadI2C();
  }

  // 6. Quét cảm biến 2 (PIR 1 & 2) -> tự mở cửa / bật đèn khi có người
  if (now - lastS2ReadTime >= s2Interval) {
    lastS2ReadTime = now;
    int pir1 = digitalRead(PIR1_PIN);
    int pir2 = digitalRead(PIR2_PIN);
    int motionNow = (pir1 == HIGH || pir2 == HIGH) ? 1 : 0;

    if (motionNow == 1 && lastMotion == 0) {
      lastMotion = 1;
      pirClearSince = 0;
      bool changed = false;

      if (!doorOpenState && motorSpeedPercent > 0) {
        autoDoorByPir = true;
        if (!ledState) autoLedByPir = true;
        moCua(autoLedByPir);
        changed = true;
      } else if (!ledState) {
        autoLedByPir = true;
        setLed(true);
        changed = true;
      } else {
        capNhatPayloadI2C();
      }

      if (changed) {
        char ack[32];
        snprintf(ack, sizeof(ack), "A,pir,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
        enqueueAck(ack);
      }
    } else if (motionNow == 0 && lastMotion == 1) {
      lastMotion = 0;
      pirClearSince = now;
      capNhatPayloadI2C();
    }
  }

  // 7. Hết chuyển động 5 giây -> tự đóng cửa / tắt đèn (nếu do PIR mở)
  if (lastMotion == 0 && pirClearSince > 0 && (now - pirClearSince >= AUTO_CLOSE_MS)) {
    pirClearSince = 0;
    bool changed = false;

    if (autoDoorByPir && doorOpenState && motorSpeedPercent > 0) {
      bool turnOffLed = autoLedByPir;
      autoDoorByPir = false;
      autoLedByPir = false;
      dongCua(turnOffLed);
      changed = true;
    } else if (autoLedByPir && ledState) {
      autoLedByPir = false;
      setLed(false);
      changed = true;
    }

    if (changed) {
      char ack[32];
      snprintf(ack, sizeof(ack), "A,pir,%d,%d", ledState ? 1 : 0, doorOpenState ? 1 : 0);
      enqueueAck(ack);
    }
  }
}