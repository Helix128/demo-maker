#include <Wire.h>
void setup() {
  Serial.begin(115200);
  delay(1000);
  Wire.begin(14, 15);
}
void loop() {
  Serial.println("Buscando pantalla...");
  bool hay = false;
  for (byte d = 1; d < 127; d++) {
    Wire.beginTransmission(d);
    if (Wire.endTransmission() == 0) {
      Serial.print("Encontrada en 0x");
      Serial.println(d, HEX);
      hay = true;
    }
  }
  if (!hay) Serial.println("NO hay pantalla");
  delay(3000);
}
