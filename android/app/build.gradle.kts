plugins { id("com.android.application") }

android {
    namespace = "com.littlewinsdev.tipjar"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.littlewinsdev.tipjar"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "0.6.0"
        buildConfigField("boolean", "PRIVATE_QA", "false")
    }
    buildFeatures { buildConfig = true }
    buildTypes {
        release { isMinifyEnabled = false }
        create("qa") {
            initWith(getByName("debug"))
            applicationIdSuffix = ".qa"
            versionNameSuffix = "-qa"
            buildConfigField("boolean", "PRIVATE_QA", "true")
            matchingFallbacks += listOf("debug")
            resValue("string", "app_name", "Tip Jar QA")
        }
        debug { resValue("string", "app_name", "Tip Jar") }
        release { resValue("string", "app_name", "Tip Jar") }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
dependencies { implementation("androidx.webkit:webkit:1.14.0") }

val qaAssets = layout.buildDirectory.dir("generated/qaAssets")
val stageQaAssets by tasks.registering(Sync::class) {
    from(rootProject.projectDir.parentFile) {
        include("index.html", "icon.svg", "manifest.webmanifest", "privacy.html", "sw.js")
    }
    into(qaAssets)
}
android.sourceSets.getByName("qa").assets.srcDir(qaAssets)
tasks.matching { it.name == "mergeQaAssets" }.configureEach { dependsOn(stageQaAssets) }
