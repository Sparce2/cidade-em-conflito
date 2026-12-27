plugins {
    id("com.android.application")
}

android {
    namespace = "com.adao.cidadeemconflito"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.adao.cidadeemconflito"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets {
        getByName("main") {
            assets.srcDirs("src/main/assets", "build/gameAssets")
        }
    }
}

// Copia o jogo (HTML/JS) para dentro do APK na hora de compilar,
// sem duplicar os arquivos no repositório.
val copyGame by tasks.registering(Copy::class) {
    from(rootProject.projectDir.resolve("../cidade-em-conflito-organizado"))
    into(layout.buildDirectory.dir("gameAssets/game"))
    exclude("backup/**")
}
tasks.named("preBuild") { dependsOn(copyGame) }
